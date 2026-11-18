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

  tabs.sort((a, b) => compareTabs(a, b, sortMode, order, recent));
  const firstIndex = Math.min(...tabs.map((tab) => tab.index));
  const activeTab = tabs.find((tab) => tab.active);
  // Insert inactive tabs first, then the active tab at its final position. This
  // avoids moving the selected tab while later tabs are still being rearranged.
  for (let index = tabs.length - 1; index >= 0; index -= 1) {
    const tab = tabs[index];
    if (tab.id === activeTab?.id) continue;
    await chrome.tabs.move(tab.id, { windowId: tab.windowId, index: firstIndex });
  }
  if (activeTab) {
    const activeIndex = tabs.findIndex((tab) => tab.id === activeTab.id);
    await chrome.tabs.move(activeTab.id, { windowId: activeTab.windowId, index: firstIndex + activeIndex });
  }
}
