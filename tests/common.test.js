const test = require("node:test");
const assert = require("node:assert/strict");
const {
  domainFor,
  normalizedRuleDomain,
  ruleMatches,
  groupDomainFor,
  normalizeSortMode,
  normalizeNewTabMode,
  normalizeMinTabsPerGroup,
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
