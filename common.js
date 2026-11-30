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
const NEW_TAB_MODES = ["auto-group", "keep-ungrouped", "off"];
const DEFAULT_NEW_TAB_MODE = "auto-group";
const DEFAULT_MIN_TABS_PER_GROUP = 1;
const TITLE_STYLES = ["domain", "short", "capitalized"];
const DEFAULT_TITLE_STYLE = "domain";
const GROUP_ORDER_MODES = ["manual", "alpha-asc", "alpha-desc", "size-desc", "recent-desc"];
const DEFAULT_GROUP_ORDER_MODE = "manual";
const UNGROUPED_POSITIONS = ["keep", "end", "start"];
const DEFAULT_UNGROUPED_POSITION = "keep";
const DUPLICATE_MATCH_MODES = ["exact", "ignore-hash", "ignore-tracking"];
const DEFAULT_DUPLICATE_MATCH_MODE = "exact";
const TRACKING_QUERY_PARAMS = new Set([
  "fbclid", "gclid", "dclid", "msclkid", "yclid", "ttclid", "twclid", "li_fat_id",
  "gbraid", "wbraid", "mc_cid", "mc_eid", "mkt_tok", "vero_id",
  "igshid", "_hsenc", "_hsmi", "hsctatracking", "_ga", "_gl",
  "ref", "ref_src", "si", "spm", "irclickid", "cjevent", "icid", "s_cid", "zanpid"
]);
const TRACKING_QUERY_PREFIXES = ["utm_", "hsa_", "pk_", "mtm_", "oly_"];
const EXPORT_SCHEMA_VERSION = 2;
const GROUP_COLORS = ["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"];
const AUTO_GROUP_COLORS = ["blue", "green", "purple", "orange", "cyan", "pink", "yellow", "red"];
const TAB_COLLATOR = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
const MULTI_PART_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk",
  "com.au", "net.au", "org.au", "edu.au", "gov.au",
  "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp",
  "co.nz", "org.nz", "net.nz", "govt.nz",
  "com.br", "org.br", "net.br", "gov.br",
  "com.mx", "com.ar", "com.co", "com.pe",
  "co.in", "org.in", "net.in", "gov.in", "ac.in",
  "co.kr", "or.kr", "go.kr",
  "com.cn", "org.cn", "net.cn", "edu.cn", "com.tw", "com.hk", "com.sg",
  "co.id", "com.my", "com.ph", "com.vn", "co.th",
  "co.za", "co.il", "org.il", "com.tr", "com.pl", "com.ua", "com.sa", "com.eg", "com.ng", "com.pk",
  "github.io", "gitlab.io", "pages.dev", "workers.dev", "vercel.app", "netlify.app",
  "appspot.com", "herokuapp.com", "fly.dev", "onrender.com", "web.app", "firebaseapp.com",
  "azurewebsites.net", "notion.site", "myshopify.com", "substack.com"
]);
const NEW_TAB_URLS = new Set([
  "chrome://newtab/",
  "chrome://newtab",
  "chrome://new-tab-page/",
  "chrome://new-tab-page",
  "edge://newtab/",
  "edge://newtab",
  "brave://newtab/",
  "brave://newtab",
  "about:blank"
]);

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

function isIpOrLocalhost(host) {
  return host === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");
}

function isValidRuleHost(value) {
  const normalized = normalizedRuleDomain(value);
  if (!normalized || /[\/?#@\s]/.test(normalized)) return false;
  if (normalized === "localhost") return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(normalized)) return true;
  if (!normalized.includes(".")) return false;
  try {
    const hostname = new URL(`https://${normalized}`).hostname.toLowerCase();
    return Boolean(hostname);
  } catch {
    return false;
  }
}

function isNewTabUrl(url) {
  if (!url) return false;
  const normalized = String(url).trim().toLowerCase();
  return NEW_TAB_URLS.has(normalized);
}

function baseDomainFor(host) {
  const normalized = normalizedRuleDomain(host);
  if (!normalized || isIpOrLocalhost(normalized)) return normalized;
  const parts = normalized.split(".");
  if (parts.length <= 2) return normalized;
  const lastTwo = parts.slice(-2).join(".");
  if (MULTI_PART_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
}

function normalizedRuleDomain(value) {
  return String(value ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "").replace(/^www\./, "").replace(/\.$/, "");
}

function normalizedPattern(value) {
  let raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return "";
  raw = raw.replace(/^https?:\/\//, "").replace(/^\*\./, "").replace(/^www\./, "");
  const slashIndex = raw.indexOf("/");
  if (slashIndex < 0) return raw.replace(/\.$/, "");
  const host = raw.slice(0, slashIndex).replace(/\.$/, "");
  let path = raw.slice(slashIndex).replace(/\*+$/, "");
  if (path.length > 1) path = path.replace(/\/+$/, "");
  return host ? `${host}${path}` : "";
}

function ruleMatches(host, ruleDomain) {
  return host === ruleDomain || host.endsWith(`.${ruleDomain}`);
}

function patternMatchScore(tabUrl, pattern) {
  const clean = normalizedPattern(pattern);
  if (!clean) return -1;
  let parsed;
  try {
    parsed = new URL(tabUrl);
  } catch {
    return -1;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return -1;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  const slashIndex = clean.indexOf("/");
  if (slashIndex < 0) {
    return ruleMatches(host, clean) ? clean.length : -1;
  }
  const patHost = clean.slice(0, slashIndex);
  const patPath = clean.slice(slashIndex);
  if (!ruleMatches(host, patHost)) return -1;
  const tabPath = parsed.pathname.toLowerCase();
  if (patPath === "/" || tabPath === patPath || tabPath.startsWith(`${patPath}/`)) {
    // Path-specific patterns outrank plain domain patterns.
    return 1000 + clean.length;
  }
  return -1;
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

function stripTabCountSuffix(title) {
  return String(title ?? "").replace(/\s\(\d+\)$/, "");
}

function normalizeTitleStyle(style) {
  return TITLE_STYLES.includes(style) ? style : DEFAULT_TITLE_STYLE;
}

function formatGroupTitle(baseKey, { titleStyle = DEFAULT_TITLE_STYLE, isCustom = false, tabCount = null, showTabCount = false } = {}) {
  let label = String(baseKey ?? "");
  if (!isCustom && label) {
    const style = normalizeTitleStyle(titleStyle);
    if (style !== "domain" && !isIpOrLocalhost(label)) {
      const parts = label.split(".");
      if (parts.length >= 3 && MULTI_PART_SUFFIXES.has(parts.slice(-2).join("."))) {
        label = parts.slice(0, -2).join(".");
      } else if (parts.length >= 2) {
        label = parts.slice(0, -1).join(".");
      }
      if (style === "capitalized" && label) {
        label = label[0].toUpperCase() + label.slice(1);
      }
    }
  }
  if (showTabCount && Number.isInteger(tabCount) && tabCount > 0) {
    return `${label} (${tabCount})`;
  }
  return label;
}

function deterministicGroupColor(key) {
  let hash = 2166136261;
  const text = String(key ?? "");
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return AUTO_GROUP_COLORS[(hash >>> 0) % AUTO_GROUP_COLORS.length];
}

function resolveGroupColor(key, baseTitle, settings = {}, customColor = null, existingColor = null) {
  const domainColors = settings.domainColors ?? {};
  const explicit = domainColors[key] ?? domainColors[baseTitle];
  if (GROUP_COLORS.includes(explicit)) return explicit;
  if (GROUP_COLORS.includes(customColor)) return customColor;
  if (settings.autoColorGroups) return deterministicGroupColor(key);
  if (GROUP_COLORS.includes(existingColor)) return existingColor;
  return "grey";
}

function resolveGroupTarget(tab, settings = {}) {
  const host = domainFor(tab);
  if (!host) return null;

  const rules = settings.domainRules ?? [];
  const exclusions = rules
    .filter((rule) => rule.action === "exclude")
    .map((rule) => normalizedRuleDomain(rule.domain))
    .filter(Boolean);
  if (exclusions.some((domain) => ruleMatches(host, domain))) return null;

  const customGroups = settings.customGroups ?? [];
  let bestCustom = null;
  let bestScore = -1;
  for (const custom of customGroups) {
    const name = String(custom?.name ?? "").trim();
    if (!name) continue;
    const patterns = Array.isArray(custom.patterns)
      ? custom.patterns
      : String(custom.patterns ?? "").split(/[\n,]+/);
    for (const pattern of patterns) {
      const score = patternMatchScore(tab.url, pattern);
      if (score > bestScore) {
        bestScore = score;
        bestCustom = custom;
      }
    }
  }
  if (bestCustom) {
    const key = bestCustom.name.trim();
    const baseTitle = formatGroupTitle(key, { titleStyle: settings.titleStyle, isCustom: true });
    return {
      key,
      baseTitle,
      color: resolveGroupColor(key, baseTitle, settings, bestCustom.color),
      isCustom: true
    };
  }

  const combineRules = rules
    .filter((rule) => rule.action === "combine")
    .map((rule) => normalizedRuleDomain(rule.domain))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  const combined = combineRules.find((domain) => ruleMatches(host, domain));
  const key = combined ?? (settings.combineSubdomainsByDefault ? baseDomainFor(host) : host);
  const baseTitle = formatGroupTitle(key, { titleStyle: settings.titleStyle, isCustom: false });
  return {
    key,
    baseTitle,
    color: resolveGroupColor(key, baseTitle, settings, null),
    isCustom: false
  };
}

function normalizeSortMode(sortMode) {
  const normalized = SORT_MODE_ALIASES[sortMode] ?? sortMode;
  return SORT_MODES.includes(normalized) ? normalized : DEFAULT_SORT_MODE;
}

function normalizeNewTabMode(mode, legacyAutoGroup = undefined, legacyPolicy = undefined) {
  if (NEW_TAB_MODES.includes(mode)) return mode;
  if (typeof legacyAutoGroup === "boolean") return legacyAutoGroup ? "auto-group" : "off";
  if (legacyPolicy === "manual") return "off";
  return DEFAULT_NEW_TAB_MODE;
}

function normalizeMinTabsPerGroup(value) {
  const num = Number.parseInt(value, 10);
  if (!Number.isFinite(num) || num < 1) return DEFAULT_MIN_TABS_PER_GROUP;
  return Math.min(num, 10);
}

function normalizeGroupOrderMode(mode) {
  return GROUP_ORDER_MODES.includes(mode) ? mode : DEFAULT_GROUP_ORDER_MODE;
}

function normalizeUngroupedPosition(position) {
  return UNGROUPED_POSITIONS.includes(position) ? position : DEFAULT_UNGROUPED_POSITION;
}

function normalizeDuplicateMatchMode(mode) {
  return DUPLICATE_MATCH_MODES.includes(mode) ? mode : DEFAULT_DUPLICATE_MATCH_MODE;
}

function duplicateKeyForUrl(rawUrl, matchMode = DEFAULT_DUPLICATE_MATCH_MODE) {
  if (!rawUrl) return "";
  const mode = normalizeDuplicateMatchMode(matchMode);
  if (mode === "exact") return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = "";
    if (mode === "ignore-tracking" && (parsed.protocol === "http:" || parsed.protocol === "https:")) {
      const kept = [];
      for (const [key, value] of parsed.searchParams.entries()) {
        const lower = key.toLowerCase();
        if (TRACKING_QUERY_PARAMS.has(lower) || TRACKING_QUERY_PREFIXES.some((prefix) => lower.startsWith(prefix))) continue;
        kept.push([key, value]);
      }
      kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
      parsed.search = "";
      for (const [key, value] of kept) parsed.searchParams.append(key, value);
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function selectDuplicateKeeper(copies, currentWindowId, order = {}) {
  const sorted = [...copies].sort((a, b) => compareTabs(a, b, "opened-newest", order));
  return sorted.find((tab) => tab.active && tab.windowId === currentWindowId)
    ?? sorted.find((tab) => tab.pinned && tab.windowId === currentWindowId)
    ?? sorted.find((tab) => tab.pinned)
    ?? sorted.find((tab) => tab.active)
    ?? sorted[0];
}

function isHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function buildBackupPayload(saved = {}) {
  const newTabMode = normalizeNewTabMode(saved.newTabMode, saved.autoGroupNewTabs, saved.newTabPolicy);
  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    settings: {
      sortMode: normalizeSortMode(saved.sortMode),
      newTabMode,
      minTabsPerGroup: normalizeMinTabsPerGroup(saved.minTabsPerGroup),
      autoUngroupBelowMin: Boolean(saved.autoUngroupBelowMin),
      regroupOnNavigation: Boolean(saved.regroupOnNavigation),
      combineSubdomainsByDefault: Boolean(saved.combineSubdomainsByDefault),
      autoColorGroups: Boolean(saved.autoColorGroups),
      titleStyle: normalizeTitleStyle(saved.titleStyle),
      showTabCount: Boolean(saved.showTabCount),
      groupOrderMode: normalizeGroupOrderMode(saved.groupOrderMode),
      ungroupedPosition: normalizeUngroupedPosition(saved.ungroupedPosition),
      autoCollapseInactive: Boolean(saved.autoCollapseInactive),
      keepAudibleGroupsExpanded: saved.keepAudibleGroupsExpanded !== false,
      protectManualGroups: saved.protectManualGroups !== false
    },
    domainRules: Array.isArray(saved.domainRules) ? saved.domainRules : [],
    customGroups: Array.isArray(saved.customGroups) ? saved.customGroups : [],
    domainColors: saved.domainColors && typeof saved.domainColors === "object" ? saved.domainColors : {},
    groupSortModesByTitle: saved.groupSortModesByTitle && typeof saved.groupSortModesByTitle === "object" ? saved.groupSortModesByTitle : {},
    savedWorkspaces: Array.isArray(saved.savedWorkspaces) ? saved.savedWorkspaces : []
  };
}

function sanitizeBackupPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Backup file must be a JSON object.");
  }
  const srcSettings = raw.settings && typeof raw.settings === "object" ? raw.settings : raw;
  const newTabMode = normalizeNewTabMode(srcSettings.newTabMode, srcSettings.autoGroupNewTabs, srcSettings.newTabPolicy);

  const domainRules = [];
  const seenRuleDomains = new Set();
  for (const rule of Array.isArray(raw.domainRules) ? raw.domainRules : []) {
    const domain = normalizedRuleDomain(rule?.domain);
    const action = rule?.action === "exclude" ? "exclude" : rule?.action === "combine" ? "combine" : null;
    if (!domain || !action || seenRuleDomains.has(domain)) continue;
    seenRuleDomains.add(domain);
    domainRules.push({ domain, action });
  }

  const customGroups = [];
  const seenCustomNames = new Set();
  for (const custom of Array.isArray(raw.customGroups) ? raw.customGroups : []) {
    const name = String(custom?.name ?? "").trim().slice(0, 40);
    const patterns = [...new Set(
      (Array.isArray(custom?.patterns) ? custom.patterns : String(custom?.patterns ?? "").split(/[\n,]+/))
        .map((item) => normalizedPattern(item))
        .filter(Boolean)
    )];
    if (!name || !patterns.length || seenCustomNames.has(name.toLowerCase())) continue;
    seenCustomNames.add(name.toLowerCase());
    customGroups.push({
      name,
      color: GROUP_COLORS.includes(custom?.color) ? custom.color : "",
      patterns
    });
  }

  const domainColors = {};
  if (raw.domainColors && typeof raw.domainColors === "object") {
    for (const [domain, color] of Object.entries(raw.domainColors)) {
      const clean = normalizedRuleDomain(domain);
      if (clean && GROUP_COLORS.includes(color)) domainColors[clean] = color;
    }
  }

  const groupSortModesByTitle = {};
  if (raw.groupSortModesByTitle && typeof raw.groupSortModesByTitle === "object") {
    for (const [title, mode] of Object.entries(raw.groupSortModesByTitle)) {
      const cleanTitle = stripTabCountSuffix(title).trim();
      if (cleanTitle) groupSortModesByTitle[cleanTitle] = normalizeSortMode(mode);
    }
  }

  const savedWorkspaces = [];
  for (const ws of Array.isArray(raw.savedWorkspaces) ? raw.savedWorkspaces : []) {
    const name = String(ws?.name ?? "").trim().slice(0, 60);
    const tabs = (Array.isArray(ws?.tabs) ? ws.tabs : [])
      .filter((tab) => isHttpUrl(tab?.url))
      .map((tab) => ({
        url: tab.url,
        pinned: Boolean(tab.pinned),
        active: Boolean(tab.active),
        groupKey: tab.groupKey === null || tab.groupKey === undefined ? null : String(tab.groupKey)
      }));
    if (!name || !tabs.length) continue;
    const groups = (Array.isArray(ws?.groups) ? ws.groups : [])
      .filter((group) => group?.key !== undefined && group?.key !== null)
      .map((group, idx) => ({
        key: String(group.key),
        title: String(group.title ?? ""),
        color: GROUP_COLORS.includes(group.color) ? group.color : "grey",
        collapsed: Boolean(group.collapsed),
        firstIndex: Number.isInteger(group.firstIndex) ? group.firstIndex : idx
      }));
    savedWorkspaces.push({
      id: typeof ws.id === "string" && ws.id ? ws.id : `imported-${savedWorkspaces.length + 1}-${Date.now()}`,
      name,
      savedAt: Number(ws.savedAt) || Date.now(),
      tabs,
      groups,
      skipped: 0
    });
  }

  return {
    newTabSettingsSchemaVersion: 3,
    sortMode: normalizeSortMode(srcSettings.sortMode),
    newTabMode,
    autoGroupNewTabs: newTabMode === "auto-group",
    minTabsPerGroup: normalizeMinTabsPerGroup(srcSettings.minTabsPerGroup),
    autoUngroupBelowMin: Boolean(srcSettings.autoUngroupBelowMin),
    regroupOnNavigation: Boolean(srcSettings.regroupOnNavigation),
    combineSubdomainsByDefault: Boolean(srcSettings.combineSubdomainsByDefault),
    autoColorGroups: Boolean(srcSettings.autoColorGroups),
    titleStyle: normalizeTitleStyle(srcSettings.titleStyle),
    showTabCount: Boolean(srcSettings.showTabCount),
    groupOrderMode: normalizeGroupOrderMode(srcSettings.groupOrderMode),
    ungroupedPosition: normalizeUngroupedPosition(srcSettings.ungroupedPosition),
    autoCollapseInactive: Boolean(srcSettings.autoCollapseInactive),
    keepAudibleGroupsExpanded: srcSettings.keepAudibleGroupsExpanded !== false,
    protectManualGroups: srcSettings.protectManualGroups !== false,
    domainRules,
    customGroups,
    domainColors,
    groupSortModesByTitle,
    savedWorkspaces
  };
}

function compareGroupEntries(a, b, mode) {
  const normalized = normalizeGroupOrderMode(mode);
  const titleA = stripTabCountSuffix(a.title ?? "");
  const titleB = stripTabCountSuffix(b.title ?? "");
  if (normalized === "alpha-asc") {
    return TAB_COLLATOR.compare(titleA, titleB) || (a.firstIndex - b.firstIndex);
  }
  if (normalized === "alpha-desc") {
    return TAB_COLLATOR.compare(titleB, titleA) || (a.firstIndex - b.firstIndex);
  }
  if (normalized === "size-desc") {
    return (b.size - a.size) || TAB_COLLATOR.compare(titleA, titleB) || (a.firstIndex - b.firstIndex);
  }
  if (normalized === "recent-desc") {
    return (b.latestRecent - a.latestRecent) || TAB_COLLATOR.compare(titleA, titleB) || (a.firstIndex - b.firstIndex);
  }
  return a.firstIndex - b.firstIndex;
}

function isTabEditLockError(error) {
  const message = String(error?.message ?? error ?? "");
  return /cannot be edited right now|dragging a tab/i.test(message);
}

async function withTabEditRetry(operation, { attempts = 4, baseDelayMs = 100 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isTabEditLockError(error) || attempt === attempts - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * (2 ** attempt)));
    }
  }
  throw lastError;
}

function compareTabs(a, b, sortMode, order = {}, recent = {}) {
  const mode = normalizeSortMode(sortMode);
  if (mode.startsWith("title-")) {
    const comparison = TAB_COLLATOR.compare(a.title ?? "", b.title ?? "");
    return (mode === "title-desc" ? -comparison : comparison) || (a.index - b.index);
  }
  if (mode.startsWith("url-")) {
    const comparison = TAB_COLLATOR.compare(a.url ?? "", b.url ?? "");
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
  const tabs = (await chrome.tabs.query({ groupId })).filter((tab) => !tab.pinned);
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
    if (currentPosition === position || currentPosition < 0) continue;
    // Everything before `position` is already final, so the wanted tab is
    // always further down; moving it up does not shift its own target index.
    try {
      await withTabEditRetry(() => chrome.tabs.move(wanted.id, { windowId: wanted.windowId, index: firstIndex + position }));
    } catch (error) {
      if (/no tab with id/i.test(String(error?.message ?? error))) continue;
      throw error;
    }
    current.splice(currentPosition, 1);
    current.splice(position, 0, wanted);
  }
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    DEFAULT_SORT_MODE,
    SORT_MODES,
    SORT_MODE_LABELS,
    SORT_MODE_ALIASES,
    NEW_TAB_MODES,
    DEFAULT_NEW_TAB_MODE,
    DEFAULT_MIN_TABS_PER_GROUP,
    TITLE_STYLES,
    DEFAULT_TITLE_STYLE,
    GROUP_ORDER_MODES,
    DEFAULT_GROUP_ORDER_MODE,
    UNGROUPED_POSITIONS,
    DEFAULT_UNGROUPED_POSITION,
    DUPLICATE_MATCH_MODES,
    DEFAULT_DUPLICATE_MATCH_MODE,
    EXPORT_SCHEMA_VERSION,
    GROUP_COLORS,
    AUTO_GROUP_COLORS,
    domainFor,
    isIpOrLocalhost,
    isValidRuleHost,
    isNewTabUrl,
    baseDomainFor,
    normalizedRuleDomain,
    normalizedPattern,
    ruleMatches,
    patternMatchScore,
    groupDomainFor,
    stripTabCountSuffix,
    normalizeTitleStyle,
    formatGroupTitle,
    deterministicGroupColor,
    resolveGroupColor,
    resolveGroupTarget,
    normalizeSortMode,
    normalizeNewTabMode,
    normalizeMinTabsPerGroup,
    normalizeGroupOrderMode,
    normalizeUngroupedPosition,
    normalizeDuplicateMatchMode,
    duplicateKeyForUrl,
    selectDuplicateKeeper,
    isHttpUrl,
    buildBackupPayload,
    sanitizeBackupPayload,
    compareGroupEntries,
    isTabEditLockError,
    withTabEditRetry,
    compareTabs,
    sortTabsWithinGroup
  };
}
