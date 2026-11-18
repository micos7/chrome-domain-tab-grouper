const DEFAULT_SORT_MODE = "opened-newest";
const SORT_MODES = ["manual", "opened-newest", "opened-oldest", "title-asc", "title-desc", "url-asc", "url-desc", "recent-first", "recent-last"];
const SORT_MODE_LABELS = {
  manual: "Manual (keep my order)",
  "opened-newest": "Opened newest first",
  "opened-oldest": "Opened oldest first",
  "title-asc": "Title A–Z",
  "title-desc": "Title Z–A",
  "url-asc": "URL A–Z",
  "url-desc": "URL Z–A",
  "recent-first": "Recently used first",
  "recent-last": "Least recently used first"
};
const SORT_MODE_ALIASES = {
  opened: "opened-newest",
  title: "title-asc",
  url: "url-asc",
  recent: "recent-first"
};
const GROUP_COLORS = ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"];

function domainFor(tab) {
  if (!tab?.url) return null;

  try {
    const url = new URL(tab.url);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return null;
  }
}

function normalizedRuleDomain(value) {
  return String(value ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "").replace(/^www\./, "").replace(/\.$/, "");
}

function ruleMatches(host, ruleDomain) {
  return host === ruleDomain || host.endsWith(`.${ruleDomain}`);
}

function groupDomainFor(host, rules = []) {
  const normalized = normalizedRuleDomain(host);
  if (!normalized) return null;

  const exclusions = rules
    .filter((rule) => rule.action === "exclude")
    .map((rule) => normalizedRuleDomain(rule.domain))
    .filter(Boolean);
  if (exclusions.some((domain) => ruleMatches(normalized, domain))) return null;

  const combineRules = rules
    .filter((rule) => rule.action === "combine")
    .map((rule) => normalizedRuleDomain(rule.domain))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  return combineRules.find((domain) => ruleMatches(normalized, domain)) ?? normalized;
}

function normalizeSortMode(sortMode) {
  const normalized = SORT_MODE_ALIASES[sortMode] ?? sortMode;
  return SORT_MODES.includes(normalized) ? normalized : DEFAULT_SORT_MODE;
}

function compareTabs(a, b, sortMode, order = {}, recent = {}) {
  const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  const mode = normalizeSortMode(sortMode);
  if (mode.startsWith("title-")) {
    const comparison = collator.compare(a.title ?? "", b.title ?? "");
    return (mode === "title-desc" ? -comparison : comparison) || (a.index - b.index);
  }
  if (mode.startsWith("url-")) {
    const comparison = collator.compare(a.url ?? "", b.url ?? "");
    return (mode === "url-desc" ? -comparison : comparison) || (a.index - b.index);
  }
  if (mode.startsWith("recent-")) {
    const comparison = (recent[b.id] ?? 0) - (recent[a.id] ?? 0) || (order[b.id] ?? 0) - (order[a.id] ?? 0);
    return mode === "recent-last" ? -comparison : comparison;
  }
  const comparison = (order[b.id] ?? 0) - (order[a.id] ?? 0);
  return (mode === "opened-oldest" ? -comparison : comparison) || (a.index - b.index);
}

async function sortTabsWithinGroup(groupId, sortMode, order = {}, recent = {}) {
  if (normalizeSortMode(sortMode) === "manual") return;
  const tabs = await chrome.tabs.query({ groupId });
  if (tabs.length < 2) return;

  const current = [...tabs].sort((a, b) => a.index - b.index);
  const sorted = [...tabs].sort((a, b) => compareTabs(a, b, sortMode, order, recent));
  const firstIndex = current[0].index;
  // Only move tabs that are out of place. Moving every tab on every sort (even
  // when the order is already correct) churns the tab strip and can leave
  // Chrome's vertical tab list showing rows out of sync with the real tabs.
  for (let position = 0; position < sorted.length; position += 1) {
    const wanted = sorted[position];
    const currentPosition = current.findIndex((tab) => tab.id === wanted.id);
    if (currentPosition === position) continue;
    // Everything before `position` is already final, so the wanted tab is
    // always further down; moving it up does not shift its own target index.
    await chrome.tabs.move(wanted.id, { windowId: wanted.windowId, index: firstIndex + position });
    current.splice(currentPosition, 1);
    current.splice(position, 0, wanted);
  }
}
