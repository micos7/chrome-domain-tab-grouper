const test = require("node:test");
const assert = require("node:assert/strict");
const {
  domainFor,
  isValidRuleHost,
  isNewTabUrl,
  baseDomainFor,
  normalizedRuleDomain,
  normalizedPattern,
  ruleMatches,
  patternMatchScore,
  groupDomainFor,
  stripTabCountSuffix,
  formatGroupTitle,
  deterministicGroupColor,
  resolveGroupColor,
  explainGroupTarget,
  resolveGroupTarget,
  normalizeSortMode,
  normalizeNewTabMode,
  normalizeMinTabsPerGroup,
  normalizeGroupOrderMode,
  normalizeUngroupedPosition,
  workspaceToMarkdown,
  duplicateKeyForUrl,
  selectDuplicateKeeper,
  buildDefaultSettings,
  buildBackupPayload,
  buildSyncPayload,
  sanitizeBackupPayload,
  compareGroupEntries,
  isTabEditLockError,
  withTabEditRetry,
  compareTabs,
  sortTabsWithinGroup
} = require("../common.js");

test("domainFor extracts normalized http/https hostnames and skips non-web URLs", () => {
  assert.equal(domainFor({ url: "https://www.Example.COM./path?a=1" }), "example.com");
  assert.equal(domainFor({ url: "http://docs.github.com/en" }), "docs.github.com");
  assert.equal(domainFor({ url: "chrome://extensions" }), null);
  assert.equal(domainFor({ url: "about:blank" }), null);
  assert.equal(domainFor({}), null);
});

test("groupDomainFor enforces exclusion priority and most-specific combine rule", () => {
  const rules = [
    { domain: "example.com", action: "combine" },
    { domain: "app.example.com", action: "combine" },
    { domain: "secret.app.example.com", action: "exclude" }
  ];
  assert.equal(groupDomainFor("blog.example.com", rules), "example.com");
  assert.equal(groupDomainFor("v2.app.example.com", rules), "app.example.com");
  assert.equal(groupDomainFor("secret.app.example.com", rules), null);
  assert.equal(groupDomainFor("sub.secret.app.example.com", rules), null);
  assert.equal(groupDomainFor("other.org", rules), "other.org");
});

test("normalizeSortMode handles aliases and invalid values", () => {
  assert.equal(normalizeSortMode("opened"), "opened-newest");
  assert.equal(normalizeSortMode("title"), "title-asc");
  assert.equal(normalizeSortMode("url"), "url-asc");
  assert.equal(normalizeSortMode("recent"), "recent-first");
  assert.equal(normalizeSortMode("manual"), "manual");
  assert.equal(normalizeSortMode("bogus"), "opened-newest");
});

test("normalizeNewTabMode migrates legacy flags cleanly", () => {
  assert.equal(normalizeNewTabMode("keep-ungrouped"), "keep-ungrouped");
  assert.equal(normalizeNewTabMode(undefined, true), "auto-group");
  assert.equal(normalizeNewTabMode(undefined, false), "off");
  assert.equal(normalizeNewTabMode(undefined, undefined, "manual"), "off");
  assert.equal(normalizeNewTabMode(undefined, undefined, undefined), "auto-group");
});

test("compareTabs uses natural numeric collation for title/url and respects order/recent", () => {
  const tabs = [
    { id: 1, index: 0, title: "Issue 10", url: "https://a.test/10" },
    { id: 2, index: 1, title: "Issue 2", url: "https://a.test/2" }
  ];
  assert.deepEqual(
    [...tabs].sort((a, b) => compareTabs(a, b, "title-asc")).map((t) => t.id),
    [2, 1]
  );
  assert.deepEqual(
    [...tabs].sort((a, b) => compareTabs(a, b, "opened-newest", { 1: 5, 2: 10 })).map((t) => t.id),
    [2, 1]
  );
  assert.deepEqual(
    [...tabs].sort((a, b) => compareTabs(a, b, "recent-first", { 1: 1, 2: 2 }, { 1: 99, 2: 10 })).map((t) => t.id),
    [1, 2]
  );
});

test("withTabEditRetry retries transient tab-drag lock errors and stops on other errors", async () => {
  assert.equal(isTabEditLockError(new Error("Tabs cannot be edited right now (user may be dragging a tab).")), true);
  assert.equal(isTabEditLockError(new Error("No tab with id: 123")), false);

  let tries = 0;
  const result = await withTabEditRetry(async () => {
    tries += 1;
    if (tries < 3) throw new Error("Tabs cannot be edited right now");
    return "ok";
  }, { attempts: 4, baseDelayMs: 5 });
  assert.equal(result, "ok");
  assert.equal(tries, 3);

  await assert.rejects(
    () => withTabEditRetry(async () => { throw new Error("Fatal error"); }, { attempts: 3, baseDelayMs: 5 }),
    /Fatal error/
  );
});

test("sortTabsWithinGroup skips pinned tabs and only moves out-of-place tabs", async () => {
  const moves = [];
  global.chrome = {
    tabs: {
      query: async () => [
        { id: 10, windowId: 1, index: 0, pinned: true, title: "Z" },
        { id: 11, windowId: 1, index: 1, pinned: false, title: "B" },
        { id: 12, windowId: 1, index: 2, pinned: false, title: "A" }
      ],
      move: async (id, opts) => { moves.push({ id, ...opts }); }
    }
  };
  await sortTabsWithinGroup(5, "title-asc");
  assert.deepEqual(moves, [{ id: 12, windowId: 1, index: 1 }]);
  delete global.chrome;
});

test("normalizedRuleDomain and ruleMatches normalize protocol, www, and trailing slashes", () => {
  assert.equal(normalizedRuleDomain(" https://www.Example.com/ "), "example.com");
  assert.equal(ruleMatches("sub.example.com", "example.com"), true);
  assert.equal(ruleMatches("badexample.com", "example.com"), false);
});

test("normalizeMinTabsPerGroup clamps values cleanly", () => {
  assert.equal(normalizeMinTabsPerGroup(undefined), 1);
  assert.equal(normalizeMinTabsPerGroup(0), 1);
  assert.equal(normalizeMinTabsPerGroup("3"), 3);
  assert.equal(normalizeMinTabsPerGroup(99), 10);
});

test("baseDomainFor handles multi-part public suffixes, localhost, and IPs", () => {
  assert.equal(baseDomainFor("docs.bbc.co.uk"), "bbc.co.uk");
  assert.equal(baseDomainFor("sub.my-app.github.io"), "my-app.github.io");
  assert.equal(baseDomainFor("mail.google.com"), "google.com");
  assert.equal(baseDomainFor("localhost"), "localhost");
  assert.equal(baseDomainFor("127.0.0.1"), "127.0.0.1");
});

test("patternMatchScore prioritizes path prefixes over domain-only patterns", () => {
  assert.equal(normalizedPattern("https://*.GitHub.com/My-Org/*"), "github.com/my-org");
  const domainScore = patternMatchScore("https://github.com/my-org/repo", "github.com");
  const pathScore = patternMatchScore("https://github.com/my-org/repo", "github.com/my-org/*");
  assert.ok(pathScore > domainScore);
  assert.equal(patternMatchScore("https://github.com/my-org-other/repo", "github.com/my-org/*"), -1);
});

test("resolveGroupTarget applies exclusions > custom groups > combine rules > base domain > title/color", () => {
  const settings = {
    domainRules: [
      { domain: "secret.github.com", action: "exclude" },
      { domain: "example.com", action: "combine" }
    ],
    customGroups: [
      { name: "Dev", color: "purple", patterns: ["github.com", "stackoverflow.com"] },
      { name: "Acme", color: "green", patterns: ["github.com/acme/*"] }
    ],
    domainColors: { "example.com": "orange" },
    combineSubdomainsByDefault: true,
    autoColorGroups: true,
    titleStyle: "capitalized"
  };

  assert.equal(resolveGroupTarget({ url: "https://secret.github.com/keys" }, settings), null);

  const acme = resolveGroupTarget({ url: "https://github.com/acme/web" }, settings);
  assert.equal(acme.key, "Acme");
  assert.equal(acme.baseTitle, "Acme");
  assert.equal(acme.color, "green");

  const dev = resolveGroupTarget({ url: "https://github.com/other/repo" }, settings);
  assert.equal(dev.key, "Dev");
  assert.equal(dev.color, "purple");

  const example = resolveGroupTarget({ url: "https://docs.example.com/guide" }, settings);
  assert.equal(example.key, "example.com");
  assert.equal(example.baseTitle, "Example");
  assert.equal(example.color, "orange");

  const bbc = resolveGroupTarget({ url: "https://news.bbc.co.uk/world" }, settings);
  assert.equal(bbc.key, "bbc.co.uk");
  assert.equal(bbc.baseTitle, "Bbc");
  assert.equal(bbc.color, deterministicGroupColor("bbc.co.uk"));
});

test("formatGroupTitle and stripTabCountSuffix round-trip tab counts cleanly", () => {
  const titled = formatGroupTitle("github.com", { titleStyle: "short", tabCount: 4, showTabCount: true });
  assert.equal(titled, "github (4)");
  assert.equal(stripTabCountSuffix(titled), "github");
  assert.equal(formatGroupTitle("My Work", { titleStyle: "short", isCustom: true, tabCount: 2, showTabCount: true }), "My Work (2)");
});

test("compareGroupEntries orders groups by name, size, and recency", () => {
  assert.equal(normalizeGroupOrderMode("invalid"), "manual");
  assert.equal(normalizeUngroupedPosition("invalid"), "keep");
  const groups = [
    { id: 1, title: "zebra (2)", size: 2, firstIndex: 0, latestRecent: 50 },
    { id: 2, title: "alpha (5)", size: 5, firstIndex: 2, latestRecent: 10 },
    { id: 3, title: "docs (1)", size: 1, firstIndex: 7, latestRecent: 90 }
  ];
  assert.deepEqual([...groups].sort((a, b) => compareGroupEntries(a, b, "alpha-asc")).map((g) => g.id), [2, 3, 1]);
  assert.deepEqual([...groups].sort((a, b) => compareGroupEntries(a, b, "alpha-desc")).map((g) => g.id), [1, 3, 2]);
  assert.deepEqual([...groups].sort((a, b) => compareGroupEntries(a, b, "size-desc")).map((g) => g.id), [2, 1, 3]);
  assert.deepEqual([...groups].sort((a, b) => compareGroupEntries(a, b, "recent-desc")).map((g) => g.id), [3, 1, 2]);
});

test("duplicateKeyForUrl handles exact, ignore-hash, and ignore-tracking modes", () => {
  const a = "https://example.com/article?b=2&utm_source=x&a=1#section1";
  const b = "https://example.com/article?a=1&b=2&fbclid=abc#section2";
  assert.notEqual(duplicateKeyForUrl(a, "exact"), duplicateKeyForUrl(b, "exact"));
  assert.equal(
    duplicateKeyForUrl("https://example.com/p#a", "ignore-hash"),
    duplicateKeyForUrl("https://example.com/p#b", "ignore-hash")
  );
  assert.equal(duplicateKeyForUrl(a, "ignore-tracking"), duplicateKeyForUrl(b, "ignore-tracking"));
  assert.equal(duplicateKeyForUrl("chrome://extensions/#tab", "ignore-hash"), "chrome://extensions/");
});

test("buildBackupPayload and sanitizeBackupPayload round-trip valid data and strip invalid entries", () => {
  const payload = buildBackupPayload({
    sortMode: "title-asc",
    newTabMode: "auto-group",
    minTabsPerGroup: 2,
    autoCollapseInactive: true,
    domainRules: [{ domain: "Example.COM", action: "combine" }],
    customGroups: [{ name: "Work", color: "blue", patterns: ["github.com", "linear.app"] }],
    domainColors: { "example.com": "orange" },
    savedWorkspaces: [{
      id: "ws-1",
      name: "Research",
      savedAt: 1000,
      tabs: [
        { url: "https://example.com", pinned: false, active: true, groupKey: "1" },
        { url: "chrome://settings", pinned: false, active: false, groupKey: null }
      ],
      groups: [{ key: "1", title: "example.com", color: "invalid-color", collapsed: true, firstIndex: 0 }]
    }]
  });

  const clean = sanitizeBackupPayload(payload);
  assert.equal(clean.sortMode, "title-asc");
  assert.equal(clean.minTabsPerGroup, 2);
  assert.equal(clean.autoCollapseInactive, true);
  assert.deepEqual(clean.domainRules, [{ domain: "example.com", action: "combine" }]);
  assert.deepEqual(clean.customGroups, [{
    name: "Work",
    color: "blue",
    patterns: ["github.com", "linear.app"],
    sortMode: "",
    keepExpandedInFocusMode: false
  }]);
  assert.equal(clean.savedWorkspaces.length, 1);
  assert.equal(clean.savedWorkspaces[0].tabs.length, 1);
  assert.equal(clean.savedWorkspaces[0].groups[0].color, "grey");
  assert.throws(() => sanitizeBackupPayload(null), /JSON object/);
});

test("resolveGroupColor preserves manual existing color when autoColorGroups is off", () => {
  assert.equal(resolveGroupColor("github.com", "github.com", { autoColorGroups: false }, null, "blue"), "blue");
  assert.equal(resolveGroupColor("github.com", "github.com", { autoColorGroups: false, domainColors: { "github.com": "red" } }, null, "blue"), "red");
  assert.equal(resolveGroupColor("github.com", "github.com", { autoColorGroups: true }, null, "blue"), deterministicGroupColor("github.com"));
  assert.equal(resolveGroupColor("github.com", "github.com", { autoColorGroups: false }, null, null), "grey");
});

test("isValidRuleHost accepts domains, localhost, and IPv4 while rejecting invalid inputs", () => {
  assert.equal(isValidRuleHost("example.com"), true);
  assert.equal(isValidRuleHost("localhost"), true);
  assert.equal(isValidRuleHost("127.0.0.1"), true);
  assert.equal(isValidRuleHost("notadomain"), false);
  assert.equal(isValidRuleHost("example.com/path"), false);
});

test("isNewTabUrl detects Chromium new tab URLs and about:blank", () => {
  assert.equal(isNewTabUrl("chrome://newtab/"), true);
  assert.equal(isNewTabUrl("chrome://new-tab-page/"), true);
  assert.equal(isNewTabUrl("edge://newtab/"), true);
  assert.equal(isNewTabUrl("about:blank"), true);
  assert.equal(isNewTabUrl("https://example.com"), false);
});

test("selectDuplicateKeeper prioritizes active current window, then pinned tabs, then newest", () => {
  const order = { 1: 1, 2: 2, 3: 3 };
  const pinnedTabs = [
    { id: 1, windowId: 10, pinned: true, active: false, index: 0 },
    { id: 2, windowId: 10, pinned: false, active: false, index: 1 }
  ];
  assert.equal(selectDuplicateKeeper(pinnedTabs, 10, order).id, 1);

  const activeWinsOverPinned = [
    { id: 1, windowId: 10, pinned: true, active: false, index: 0 },
    { id: 2, windowId: 10, pinned: false, active: true, index: 1 }
  ];
  assert.equal(selectDuplicateKeeper(activeWinsOverPinned, 10, order).id, 2);
});

test("duplicateKeyForUrl strips expanded tracking params and prefixes", () => {
  const a = "https://example.com/item?id=5&ttclid=123&pk_campaign=spring&_ga=xyz";
  const b = "https://example.com/item?id=5&hsa_acc=99&gbraid=abc";
  assert.equal(duplicateKeyForUrl(a, "ignore-tracking"), duplicateKeyForUrl(b, "ignore-tracking"));
});

test("Rule Engine v2 supports mid-path globs, host globs, ports, and title: matchers", () => {
  assert.ok(patternMatchScore({ url: "https://github.com/my-org/repo/pulls" }, "github.com/*/pulls") > 1000);
  assert.equal(patternMatchScore({ url: "https://github.com/my-org/repo/issues" }, "github.com/*/pulls"), -1);
  assert.ok(patternMatchScore({ url: "https://docs.alpha.example.com/guide" }, "docs.*.example.com") > 0);
  assert.ok(patternMatchScore({ url: "http://localhost:3000/app" }, "localhost:3000") > 100);
  assert.equal(patternMatchScore({ url: "http://localhost:8080/app" }, "localhost:3000"), -1);
  assert.ok(patternMatchScore({ url: "https://any.test/x", title: "JIRA-42 Fix bug" }, "title:JIRA") > 500);
  assert.equal(patternMatchScore({ url: "https://any.test/x", title: "Docs" }, "title:JIRA"), -1);
});

test("domainFor respects includePortForLocalhost and explainGroupTarget traces priority", () => {
  assert.equal(domainFor({ url: "http://localhost:3000/app" }, { includePortForLocalhost: true }), "localhost:3000");
  assert.equal(domainFor({ url: "http://localhost:3000/app" }, { includePortForLocalhost: false }), "localhost");

  const settings = {
    includePortForLocalhost: true,
    customGroups: [
      { name: "PRs", color: "purple", patterns: ["github.com/*/pulls"], sortMode: "title-asc", keepExpandedInFocusMode: true }
    ]
  };
  const trace = explainGroupTarget({ url: "https://github.com/acme/web/pulls", title: "Open PRs" }, settings);
  assert.equal(trace.matchedBy, "custom");
  assert.equal(trace.target.key, "PRs");
  assert.equal(trace.target.sortMode, "title-asc");
  assert.equal(trace.target.keepExpandedInFocusMode, true);
});

test("workspaceToMarkdown exports pinned, grouped, and ungrouped tabs cleanly", () => {
  const md = workspaceToMarkdown({
    name: "Sprint",
    savedAt: Date.UTC(2026, 10, 30),
    groups: [{ key: "g1", title: "Dev", color: "purple", collapsed: false, firstIndex: 1 }],
    tabs: [
      { url: "https://mail.google.com", title: "Mail", pinned: true, groupKey: null },
      { url: "https://github.com/org/repo", title: "Repo [Main]", pinned: false, groupKey: "g1" },
      { url: "https://example.com", title: "", pinned: false, groupKey: null }
    ]
  });
  assert.match(md, /# Sprint/);
  assert.match(md, /## Pinned/);
  assert.match(md, /## Dev/);
  assert.match(md, /\[Repo \\\[Main\\\]\]\(https:\/\/github\.com\/org\/repo\)/);
  assert.match(md, /## Ungrouped/);
});

test("buildSyncPayload and buildDefaultSettings exclude workspaces and round-trip cleanly", () => {
  const defaults = buildDefaultSettings();
  assert.equal(defaults.protectManualGroups, true);
  assert.equal(defaults.badgeMode, "off");
  const sync = buildSyncPayload({ ...defaults, savedWorkspaces: [{ id: "1", name: "Big", tabs: [] }] });
  assert.equal("savedWorkspaces" in sync, false);
  const sanitized = sanitizeBackupPayload(sync);
  assert.equal(sanitized.protectManualGroups, true);
});
