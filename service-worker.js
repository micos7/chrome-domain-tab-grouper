if (typeof importScripts === "function") {
  importScripts("common.js");
} else if (typeof require === "function") {
  Object.assign(globalThis, require("./common.js"));
}

const MENU_ID = "group-tabs-by-domain";
const SORT_GROUP_MENU_ID = "sort-tab-group";
const SORT_GROUP_ITEM_PREFIX = "sort-tab-group-";
const COLOR_MENU_ID = "set-domain-color";
const COLOR_ITEM_PREFIX = "set-domain-color-";
const RULES_MENU_ID = "domain-quick-rules";
const RULE_EXCLUDE_ID = "domain-rule-exclude";
const RULE_COMBINE_ID = "domain-rule-combine";
const GROUP_ACTIONS_MENU_ID = "group-quick-actions";
const GROUP_ACTION_SLEEP_ID = "group-action-sleep";
const GROUP_ACTION_UNGROUP_ID = "group-action-ungroup";
const GROUP_ACTION_SAVE_WS_ID = "group-action-save-workspace";
const GROUP_ACTION_DEDUP_ID = "group-action-dedup";
const OPEN_SIDEPANEL_MENU_ID = "open-side-panel-dashboard";
const MAX_MANAGED_DOMAINS = 250;
const MAX_UNDO_DEPTH = 8;
const MAX_AUTO_SNAPSHOTS = 5;
const ALARM_AUTO_SLEEP = "auto-sleep-inactive";
const ALARM_AUTO_SNAPSHOT = "auto-snapshot-windows";
const ALARM_RESUME_PAUSE = "resume-auto-group-pause";
const groupCollapsedState = new Map();
let metadataQueue = Promise.resolve();
let newTabSettingsMigration = null;
const automaticGroupingInProgress = new Set();
const pendingNewTabIds = new Set();
const workspaceRestoreWindowIds = new Set();
const undoInProgressWindowIds = new Set();
const scheduledGroupSorts = new Map();
const scheduledNavRegroups = new Map();
const scheduledWindowCleanups = new Map();
const scheduledWindowAttaches = new Map();
const windowGroupingQueues = new Map();
const startupRestoredTabIds = new Set();
let startupRestoreInProgress = false;
let badgeFlashTimer = null;
let syncWriteInFlight = false;
const SYNC_STORAGE_KEY = "syncedSettingsV3";

async function pushSettingsToSync() {
  if (!chrome.storage.sync) return { ok: false, reason: "Chrome sync storage unavailable." };
  const saved = await chrome.storage.local.get(null);
  if (!saved.syncSettingsEnabled) return { ok: false, reason: "Sync is disabled." };
  const payload = buildSyncPayload(saved);
  const serializedSize = new Blob([JSON.stringify(payload)]).size;
  if (serializedSize > 7800) {
    throw new Error(`Synced settings (${serializedSize} bytes) exceed Chrome's 8 KB per-item sync limit. Reduce rules or export JSON instead.`);
  }
  syncWriteInFlight = true;
  try {
    await chrome.storage.sync.set({ [SYNC_STORAGE_KEY]: payload });
    return { ok: true, bytes: serializedSize };
  } finally {
    setTimeout(() => { syncWriteInFlight = false; }, 300);
  }
}

async function pullSettingsFromSync() {
  if (!chrome.storage.sync) return { ok: false };
  const result = await chrome.storage.sync.get(SYNC_STORAGE_KEY);
  const remote = result?.[SYNC_STORAGE_KEY];
  if (!remote || typeof remote !== "object") return { ok: false, empty: true };
  const sanitized = sanitizeBackupPayload(remote);
  delete sanitized.savedWorkspaces;
  syncWriteInFlight = true;
  try {
    await chrome.storage.local.set({ ...sanitized, syncSettingsEnabled: true });
    await refreshExistingGroups().catch(() => {});
    return { ok: true };
  } finally {
    setTimeout(() => { syncWriteInFlight = false; }, 300);
  }
}

function isAutoGroupingPaused(settings) {
  const pausedUntil = Number(settings?.autoGroupPausedUntil) || 0;
  if (pausedUntil === -1) return true;
  return pausedUntil > Date.now();
}

async function setAutoGroupPause(durationMinutes = 0) {
  let autoGroupPausedUntil = 0;
  if (durationMinutes === -1) {
    autoGroupPausedUntil = -1;
    if (chrome.alarms) await chrome.alarms.clear(ALARM_RESUME_PAUSE);
  } else if (durationMinutes > 0) {
    autoGroupPausedUntil = Date.now() + durationMinutes * 60 * 1000;
    if (chrome.alarms) await chrome.alarms.create(ALARM_RESUME_PAUSE, { delayInMinutes: durationMinutes });
  } else {
    autoGroupPausedUntil = 0;
    if (chrome.alarms) await chrome.alarms.clear(ALARM_RESUME_PAUSE);
  }
  await chrome.storage.local.set({ autoGroupPausedUntil });
  await refreshWindowBadge();
  return { paused: autoGroupPausedUntil === -1 || autoGroupPausedUntil > Date.now(), pausedUntil: autoGroupPausedUntil };
}

async function refreshWindowBadge(windowId = null) {
  if (!chrome.action?.setBadgeText || badgeFlashTimer) return;
  try {
    const settings = await loadSettings();
    if (isAutoGroupingPaused(settings)) {
      await chrome.action.setBadgeBackgroundColor({ color: "#d97706" });
      await chrome.action.setBadgeText({ text: "⏸" });
      return;
    }
    if (settings.badgeMode === "off") {
      await chrome.action.setBadgeText({ text: "" });
      return;
    }
    let targetWindowId = windowId;
    if (targetWindowId === null || targetWindowId === undefined) {
      const focused = await chrome.windows.getLastFocused().catch(() => null);
      targetWindowId = focused?.id;
    }
    if (targetWindowId === undefined || targetWindowId === null || targetWindowId < 0) {
      await chrome.action.setBadgeText({ text: "" });
      return;
    }
    let count = 0;
    if (settings.badgeMode === "tabs") {
      const tabs = await chrome.tabs.query({ windowId: targetWindowId });
      count = tabs.length;
    } else if (settings.badgeMode === "groups") {
      const groups = await chrome.tabGroups.query({ windowId: targetWindowId });
      count = groups.length;
    }
    await chrome.action.setBadgeBackgroundColor({ color: "#1769e0" });
    await chrome.action.setBadgeText({ text: count > 0 ? String(count) : "" });
  } catch {
    // Ignore transient badge errors if window closed.
  }
}

async function flashBadge(text, color = "#1769e0", durationMs = 1800) {
  if (!chrome.action?.setBadgeText) return;
  try {
    if (badgeFlashTimer) clearTimeout(badgeFlashTimer);
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text: String(text ?? "").slice(0, 4) });
    badgeFlashTimer = setTimeout(async () => {
      badgeFlashTimer = null;
      await refreshWindowBadge().catch(() => {});
    }, durationMs);
  } catch (error) {
    console.warn("Could not flash action badge", error);
  }
}

async function setSessionWindowFlag(key, windowId, active) {
  const set = key === "workspaceRestoreWindowIds" ? workspaceRestoreWindowIds : undoInProgressWindowIds;
  if (active) set.add(windowId);
  else set.delete(windowId);
  if (!chrome.storage.session) return;
  try {
    const saved = await chrome.storage.session.get(key);
    const ids = new Set(saved[key] ?? []);
    if (active) ids.add(windowId);
    else ids.delete(windowId);
    await chrome.storage.session.set({ [key]: [...ids] });
  } catch (error) {
    console.warn(`Could not persist ${key}`, error);
  }
}

async function hasSessionWindowFlag(key, windowId) {
  const set = key === "workspaceRestoreWindowIds" ? workspaceRestoreWindowIds : undoInProgressWindowIds;
  if (set.has(windowId)) return true;
  if (!chrome.storage.session) return false;
  try {
    const saved = await chrome.storage.session.get(key);
    const active = (saved[key] ?? []).includes(windowId);
    if (active) set.add(windowId);
    return active;
  } catch {
    return false;
  }
}

function scheduleWindowCleanup(windowId) {
  if (windowId === undefined) return;
  const existing = scheduledWindowCleanups.get(windowId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(async () => {
    scheduledWindowCleanups.delete(windowId);
    if (await hasSessionWindowFlag("workspaceRestoreWindowIds", windowId)) return;
    if (await hasSessionWindowFlag("undoInProgressWindowIds", windowId)) return;
    await cleanupSmallGroups(windowId).catch((error) => console.warn("Could not clean up small groups", error));
  }, 150);
  scheduledWindowCleanups.set(windowId, timer);
}

function scheduleAttachedTabGrouping(windowId, tabId) {
  if (windowId === undefined) return;
  const cleanupTimer = scheduledWindowCleanups.get(windowId);
  if (cleanupTimer) {
    clearTimeout(cleanupTimer);
    scheduledWindowCleanups.delete(windowId);
  }
  const existing = scheduledWindowAttaches.get(windowId);
  const tabIds = existing?.tabIds ?? new Set();
  if (tabId !== undefined) tabIds.add(tabId);
  if (existing?.timer) clearTimeout(existing.timer);
  const timer = setTimeout(async () => {
    scheduledWindowAttaches.delete(windowId);
    await handleAttachedTabs(windowId, [...tabIds]).catch((error) => {
      console.warn("Could not reconcile attached tabs", error);
    });
  }, 150);
  scheduledWindowAttaches.set(windowId, { timer, tabIds });
}

async function handleAttachedTabs(windowId, attachedTabIds = []) {
  if (windowId === undefined || startupRestoreInProgress) return;
  if (await hasSessionWindowFlag("workspaceRestoreWindowIds", windowId)) return;
  if (await hasSessionWindowFlag("undoInProgressWindowIds", windowId)) return;

  const settings = await loadSettings();
  const incomingTabIds = new Set(attachedTabIds.filter((id) => id !== undefined && !startupRestoredTabIds.has(id)));

  if (!isAutoGroupingPaused(settings) && incomingTabIds.size > 0) {
    const [tabs, groups] = await Promise.all([
      chrome.tabs.query({ windowId }),
      chrome.tabGroups.query({ windowId })
    ]);
    const groupById = new Map(groups.map((group) => [group.id, group]));
    const targetsToGroup = new Map();

    for (const tab of tabs) {
      if (tab.id === undefined || tab.pinned || !incomingTabIds.has(tab.id)) continue;
      const target = resolveGroupTarget(tab, settings);
      if (!target) continue;
      const matchingGroups = groups.filter((group) => groupMatchesTarget(group, target));

      if (tab.groupId >= 0) {
        const currentGroup = groupById.get(tab.groupId);
        // Merge duplicate domain groups when a grouped tab or group is moved back from another window.
        if (currentGroup && groupMatchesTarget(currentGroup, target) && matchingGroups.length > 1) {
          targetsToGroup.set(target.key, target);
        }
      } else if (settings.newTabMode === "auto-group") {
        targetsToGroup.set(target.key, target);
      }
    }

    for (const target of targetsToGroup.values()) {
      await groupTabsForTarget(windowId, target, settings, {
        waitForMetadata: false,
        automatic: true,
        incomingTabIds
      });
    }
  }

  await cleanupSmallGroups(windowId, settings);
  await refreshWindowBadge(windowId);
}

function releaseStartupTab(tabId) {
  // Chrome can finish restoring a tab before its title settles. Keep it out of
  // automatic sorting briefly after load so startup updates do not move it.
  setTimeout(() => startupRestoredTabIds.delete(tabId), 2000);
}

function scheduleGroupSort(groupId, settings = null, group = null) {
  const existing = scheduledGroupSorts.get(groupId);
  if (existing) clearTimeout(existing.timer);

  const sort = { settings, group, timer: null };
  sort.timer = setTimeout(async () => {
    scheduledGroupSorts.delete(groupId);
    await sortGroup(groupId, sort.settings, sort.group).catch((error) => console.warn("Could not sort tab group", error));
  }, 150);
  scheduledGroupSorts.set(groupId, sort);
}

// Automatic sorts are deferred while the window's active tab is inside the
// group, so clicking a tab never moves it (or its neighbours) out from under
// the pointer. The group is sorted once the user switches to a tab outside it.
const deferredGroupSorts = new Set();
const activeGroupByWindow = new Map();
let activeGroupStateLoaded = null;

function loadActiveGroupState() {
  activeGroupStateLoaded ??= (async () => {
    if (!chrome.storage.session) return;
    try {
      const saved = await chrome.storage.session.get(["deferredGroupSorts", "activeGroupByWindow"]);
      for (const id of saved.deferredGroupSorts ?? []) deferredGroupSorts.add(id);
      for (const [windowId, groupId] of Object.entries(saved.activeGroupByWindow ?? {})) {
        if (!activeGroupByWindow.has(Number(windowId))) activeGroupByWindow.set(Number(windowId), groupId);
      }
    } catch (error) {
      console.warn("Could not read active group state", error);
    }
  })();
  return activeGroupStateLoaded;
}

async function saveActiveGroupState() {
  if (!chrome.storage.session) return;
  try {
    await chrome.storage.session.set({
      deferredGroupSorts: [...deferredGroupSorts],
      activeGroupByWindow: Object.fromEntries(activeGroupByWindow)
    });
  } catch (error) {
    console.warn("Could not save active group state", error);
  }
}

async function requestAutomaticGroupSort(groupId, windowId, settings, group) {
  await loadActiveGroupState();
  const [activeTab] = await chrome.tabs.query({ active: true, windowId });
  if (activeTab?.groupId === groupId) {
    deferredGroupSorts.add(groupId);
    await saveActiveGroupState();
    return;
  }
  scheduleGroupSort(groupId, settings, group);
}

function enqueueMetadata(task) {
  metadataQueue = metadataQueue.then(task).catch((error) => console.warn("Tab metadata update failed", error));
  return metadataQueue;
}

async function persistPendingNewTab(tabId) {
  pendingNewTabIds.add(tabId);
  if (!chrome.storage.session) return;
  try {
    const saved = await chrome.storage.session.get("pendingNewTabIds");
    const ids = new Set(saved.pendingNewTabIds ?? []);
    ids.add(tabId);
    await chrome.storage.session.set({ pendingNewTabIds: [...ids] });
  } catch (error) {
    console.warn("Could not persist pending tab state", error);
  }
}

async function isPendingNewTab(tabId) {
  if (pendingNewTabIds.has(tabId)) return true;
  if (!chrome.storage.session) return false;
  try {
    const saved = await chrome.storage.session.get("pendingNewTabIds");
    const pending = (saved.pendingNewTabIds ?? []).includes(tabId);
    if (pending) pendingNewTabIds.add(tabId);
    return pending;
  } catch (error) {
    console.warn("Could not read pending tab state", error);
    return false;
  }
}

async function clearPendingNewTab(tabId) {
  pendingNewTabIds.delete(tabId);
  if (!chrome.storage.session) return;
  try {
    const saved = await chrome.storage.session.get("pendingNewTabIds");
    await chrome.storage.session.set({
      pendingNewTabIds: (saved.pendingNewTabIds ?? []).filter((id) => id !== tabId)
    });
  } catch (error) {
    console.warn("Could not clear stored pending tab state", error);
  }
}

async function migrateNewTabSettings() {
  const saved = await chrome.storage.local.get(["newTabSettingsSchemaVersion", "newTabMode", "autoGroupNewTabs", "newTabPolicy"]);
  if (saved.newTabSettingsSchemaVersion >= 3 && NEW_TAB_MODES.includes(saved.newTabMode)) return;

  const newTabMode = normalizeNewTabMode(saved.newTabMode, saved.autoGroupNewTabs, saved.newTabPolicy);
  await chrome.storage.local.set({
    newTabSettingsSchemaVersion: 3,
    newTabMode,
    autoGroupNewTabs: newTabMode === "auto-group"
  });
}

function ensureNewTabSettings() {
  newTabSettingsMigration ??= migrateNewTabSettings();
  return newTabSettingsMigration;
}

async function ensureMetadata() {
  const saved = await chrome.storage.local.get([
    "tabOpenOrder",
    "tabRecentOrder",
    "tabOpenUrl",
    "tabLastActiveAt",
    "nextTabOrder",
    "nextTabOpenOrder",
    "nextTabRecentOrder"
  ]);
  let order = saved.tabOpenOrder;
  let recent = saved.tabRecentOrder;
  const openUrl = saved.tabOpenUrl ?? {};
  const lastActiveAt = saved.tabLastActiveAt ?? {};
  let changed = false;
  let currentTabs = null;
  const now = Date.now();

  if (!order) {
    currentTabs = await chrome.tabs.query({});
    order = {};
    let sequence = 0;
    for (const tab of currentTabs.sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index))) {
      if (tab.id === undefined) continue;
      order[tab.id] = ++sequence;
      if (tab.url) openUrl[tab.id] = tab.url;
      if (lastActiveAt[tab.id] === undefined) lastActiveAt[tab.id] = tab.lastAccessed ?? now;
    }
    changed = true;
  }

  recent ??= { ...order };
  if (!saved.tabOpenUrl || !saved.tabLastActiveAt) {
    currentTabs ??= await chrome.tabs.query({});
    for (const tab of currentTabs) {
      if (tab.id === undefined) continue;
      if (tab.url) openUrl[tab.id] = tab.url;
      if (lastActiveAt[tab.id] === undefined) lastActiveAt[tab.id] = tab.lastAccessed ?? now;
    }
    changed = true;
  }
  const highestSavedOrder = Math.max(0, ...Object.values(order).map((value) => Number(value) || 0));
  const nextTabOrder = Math.max(
    Number(saved.nextTabOrder) || 0,
    Number(saved.nextTabOpenOrder) || 0,
    highestSavedOrder
  );
  const highestRecentOrder = Math.max(0, ...Object.values(recent).map((value) => Number(value) || 0));
  const nextTabRecentOrder = Math.max(Number(saved.nextTabRecentOrder) || 0, highestRecentOrder);
  const initialized = { tabOpenOrder: order, tabRecentOrder: recent, tabLastActiveAt: lastActiveAt, nextTabOrder, nextTabRecentOrder };
  if (!saved.tabRecentOrder || !saved.tabLastActiveAt || saved.nextTabOrder !== nextTabOrder || saved.nextTabRecentOrder !== nextTabRecentOrder) changed = true;
  if (changed || !saved.tabOpenUrl) {
    await chrome.storage.local.set({ ...initialized, tabOpenUrl: openUrl });
  }
  return initialized;
}

async function pruneStaleGroupMetadata() {
  const [groups, saved] = await Promise.all([
    chrome.tabGroups.query({}),
    chrome.storage.local.get(["groupSortModes", "managedDomains", "domainRules", "domainColors"])
  ]);
  const liveGroupIds = new Set(groups.map((group) => String(group.id)));
  const liveGroupTitles = new Set(groups.map((group) => stripTabCountSuffix(group.title)).filter(Boolean));
  const updates = {};

  const groupSortModes = saved.groupSortModes ?? {};
  const prunedModes = {};
  let modesChanged = false;
  for (const [id, pref] of Object.entries(groupSortModes)) {
    if (liveGroupIds.has(id)) prunedModes[id] = pref;
    else modesChanged = true;
  }
  if (modesChanged) updates.groupSortModes = prunedModes;

  const managed = saved.managedDomains ?? [];
  if (managed.length > MAX_MANAGED_DOMAINS) {
    const keep = new Set([
      ...liveGroupTitles,
      ...Object.keys(saved.domainColors ?? {}),
      ...(saved.domainRules ?? []).map((rule) => rule.domain)
    ]);
    const recentManaged = managed.filter((domain) => !keep.has(domain)).slice(-MAX_MANAGED_DOMAINS);
    updates.managedDomains = [...new Set([...keep, ...recentManaged])];
  }

  if (Object.keys(updates).length) await chrome.storage.local.set(updates);
}

async function reconcileRestoredTabs() {
  const tabs = await chrome.tabs.query({});
  const saved = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder", "tabOpenUrl", "nextTabOrder", "nextTabOpenOrder", "nextTabRecentOrder"]);
  const previousOrder = saved.tabOpenOrder ?? {};
  const previousRecent = saved.tabRecentOrder ?? {};
  const previousUrl = saved.tabOpenUrl ?? {};
  const byUrl = new Map();

  for (const [tabId, url] of Object.entries(previousUrl)) {
    if (!url || previousOrder[tabId] === undefined) continue;
    const records = byUrl.get(url) ?? [];
    records.push({ order: Number(previousOrder[tabId]) || 0, recent: Number(previousRecent[tabId]) || 0 });
    byUrl.set(url, records);
  }
  for (const records of byUrl.values()) records.sort((a, b) => a.order - b.order);

  const order = {};
  const recent = {};
  const openUrl = {};
  let next = Math.max(Number(saved.nextTabOrder) || 0, Number(saved.nextTabOpenOrder) || 0);
  let nextRecent = Math.max(Number(saved.nextTabRecentOrder) || 0, ...Object.values(previousRecent).map((value) => Number(value) || 0));
  const currentTabs = tabs
    .filter((tab) => tab.id !== undefined)
    .sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index));

  for (const tab of currentTabs) {
    const records = tab.url ? byUrl.get(tab.url) : null;
    const restored = records?.shift();
    const sequence = restored?.order || ++next;
    order[tab.id] = sequence;
    recent[tab.id] = restored?.recent || sequence;
    if (tab.url) openUrl[tab.id] = tab.url;
    next = Math.max(next, sequence);
    nextRecent = Math.max(nextRecent, recent[tab.id]);
  }

  await chrome.storage.local.set({
    tabOpenOrder: order,
    tabRecentOrder: recent,
    tabOpenUrl: openUrl,
    nextTabOrder: next,
    nextTabRecentOrder: nextRecent
  });
  await pruneStaleGroupMetadata();
}

async function loadSettings() {
  await ensureNewTabSettings();
  const saved = await chrome.storage.local.get([
    "sortMode",
    "groupSortModes",
    "groupSortModesByTitle",
    "domainRules",
    "customGroups",
    "domainColors",
    "managedDomains",
    "newTabMode",
    "autoGroupNewTabs",
    "newTabPolicy",
    "minTabsPerGroup",
    "autoUngroupBelowMin",
    "regroupOnNavigation",
    "combineSubdomainsByDefault",
    "autoColorGroups",
    "titleStyle",
    "showTabCount",
    "groupOrderMode",
    "ungroupedPosition",
    "autoCollapseInactive",
    "keepAudibleGroupsExpanded",
    "protectManualGroups",
    "includePortForLocalhost",
    "badgeMode",
    "syncSettingsEnabled",
    "autoSleepMinutes",
    "autoSleepProtectActiveGroup",
    "autoSleepOnCollapse",
    "autoSleepExcludeDomains",
    "autoSnapshotEnabled",
    "restoreWorkspacesSleeping",
    "autoGroupPausedUntil"
  ]);
  const newTabMode = normalizeNewTabMode(saved.newTabMode, saved.autoGroupNewTabs, saved.newTabPolicy);
  return {
    sortMode: normalizeSortMode(saved.sortMode),
    groupSortModes: saved.groupSortModes ?? {},
    groupSortModesByTitle: saved.groupSortModesByTitle ?? {},
    domainRules: saved.domainRules ?? [],
    customGroups: saved.customGroups ?? [],
    domainColors: saved.domainColors ?? {},
    managedDomains: saved.managedDomains ?? [],
    newTabMode,
    autoGroupNewTabs: newTabMode === "auto-group",
    minTabsPerGroup: normalizeMinTabsPerGroup(saved.minTabsPerGroup),
    autoUngroupBelowMin: Boolean(saved.autoUngroupBelowMin),
    regroupOnNavigation: Boolean(saved.regroupOnNavigation),
    protectManualGroups: saved.protectManualGroups !== false,
    includePortForLocalhost: Boolean(saved.includePortForLocalhost),
    combineSubdomainsByDefault: Boolean(saved.combineSubdomainsByDefault),
    autoColorGroups: Boolean(saved.autoColorGroups),
    titleStyle: normalizeTitleStyle(saved.titleStyle),
    showTabCount: Boolean(saved.showTabCount),
    badgeMode: normalizeBadgeMode(saved.badgeMode),
    groupOrderMode: normalizeGroupOrderMode(saved.groupOrderMode),
    ungroupedPosition: normalizeUngroupedPosition(saved.ungroupedPosition),
    autoCollapseInactive: Boolean(saved.autoCollapseInactive),
    keepAudibleGroupsExpanded: saved.keepAudibleGroupsExpanded !== false,
    syncSettingsEnabled: Boolean(saved.syncSettingsEnabled),
    autoSleepMinutes: normalizeAutoSleepMinutes(saved.autoSleepMinutes),
    autoSleepProtectActiveGroup: saved.autoSleepProtectActiveGroup !== false,
    autoSleepOnCollapse: Boolean(saved.autoSleepOnCollapse),
    autoSleepExcludeDomains: saved.autoSleepExcludeDomains !== undefined
      ? normalizeExcludeDomainsList(saved.autoSleepExcludeDomains)
      : [...DEFAULT_AUTO_SLEEP_EXCLUDE_DOMAINS],
    autoSnapshotEnabled: Boolean(saved.autoSnapshotEnabled),
    restoreWorkspacesSleeping: Boolean(saved.restoreWorkspacesSleeping),
    autoGroupPausedUntil: Number(saved.autoGroupPausedUntil) || 0
  };
}

function isManagedGroup(group, settings) {
  if (!group?.title) return false;
  const base = stripTabCountSuffix(group.title);
  return settings.managedDomains.includes(base) || settings.managedDomains.includes(group.title);
}

function customGroupForTitle(title, settings) {
  const base = stripTabCountSuffix(title ?? "");
  if (!base) return null;
  return (settings.customGroups ?? []).find((custom) => String(custom?.name ?? "").trim() === base) ?? null;
}

function sortModeForGroup(group, settings) {
  const groupBaseTitle = stripTabCountSuffix(group.title ?? "");
  const savedForId = settings.groupSortModes[group.id];
  const idMode = typeof savedForId === "string"
    ? savedForId
    : stripTabCountSuffix(savedForId?.title ?? "") === groupBaseTitle && savedForId?.color === group.color
      ? savedForId.mode
      : null;
  const titleMode = groupBaseTitle
    ? (settings.groupSortModesByTitle[groupBaseTitle] ?? settings.groupSortModesByTitle[group.title])
    : null;
  const customRuleMode = customGroupForTitle(group.title, settings)?.sortMode || null;
  return normalizeSortMode(idMode ?? titleMode ?? customRuleMode ?? settings.sortMode);
}

async function sortGroup(groupId, settings = null, group = null) {
  settings ??= await loadSettings();
  group ??= await chrome.tabGroups.get(groupId).catch(() => null);
  if (!group) return;
  const metadata = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder"]);
  await sortTabsWithinGroup(groupId, sortModeForGroup(group, settings), metadata.tabOpenOrder ?? {}, metadata.tabRecentOrder ?? {});
}

async function placeUngroupedTab(tab) {
  if (tab.id === undefined || tab.windowId === undefined || tab.pinned) return;
  if (tab.openerTabId === undefined) return;

  const opener = await chrome.tabs.get(tab.openerTabId).catch(() => null);
  if (!opener || opener.windowId !== tab.windowId) return;

  const windowTabs = await chrome.tabs.query({ windowId: tab.windowId });
  const pinnedCount = windowTabs.filter((item) => item.pinned).length;
  let targetIndex;
  if (opener.groupId >= 0) {
    const groupTabs = windowTabs.filter((item) => item.groupId === opener.groupId);
    targetIndex = groupTabs.length ? Math.max(...groupTabs.map((item) => item.index)) + 1 : opener.index + 1;
  } else {
    targetIndex = opener.index + 1;
  }
  targetIndex = Math.max(targetIndex, pinnedCount);
  if (tab.index === targetIndex) return;
  await withTabEditRetry(() => chrome.tabs.move(tab.id, { windowId: tab.windowId, index: targetIndex }));
}

async function processNewTab(tabId, createdFromTabId = undefined) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.id === undefined || tab.windowId === undefined || !(await isPendingNewTab(tabId))) return;
  if ((await hasSessionWindowFlag("workspaceRestoreWindowIds", tab.windowId))
    || (await hasSessionWindowFlag("undoInProgressWindowIds", tab.windowId))
    || tab.pinned) {
    await clearPendingNewTab(tabId);
    return;
  }
  if (automaticGroupingInProgress.has(tabId)) return;
  automaticGroupingInProgress.add(tabId);
  let keepPendingForNewTabPage = false;
  try {
    const settings = await loadSettings();
    if (settings.newTabMode === "off" || isAutoGroupingPaused(settings)) return;
    if (tab.status !== "complete") return;
    const url = tab.url || tab.pendingUrl;
    if (isNewTabUrl(url)) {
      keepPendingForNewTabPage = true;
      return;
    }
    if (settings.newTabMode === "keep-ungrouped") {
      if (tab.groupId >= 0) await withTabEditRetry(() => chrome.tabs.ungroup([tabId]));
      await placeUngroupedTab({ ...tab, openerTabId: tab.openerTabId ?? createdFromTabId });
      return;
    }

    const target = { ...tab, url };
    const resolved = resolveGroupTarget(target, settings);
    if (!resolved) {
      if (tab.groupId >= 0) await withTabEditRetry(() => chrome.tabs.ungroup([tabId]));
      await placeUngroupedTab({ ...tab, openerTabId: tab.openerTabId ?? createdFromTabId });
      return;
    }
    if (tab.groupId >= 0) {
      // Restored tabs (and links opened from a grouped tab) arrive already in
      // the right group. Regrouping the whole window would re-sort it under the
      // user, so just request a sort, which waits if they are in the group.
      const currentGroup = await chrome.tabGroups.get(tab.groupId).catch(() => null);
      const currentBase = stripTabCountSuffix(currentGroup?.title ?? "");
      if (currentGroup && (currentBase === resolved.baseTitle || currentBase === resolved.key)) {
        if (settings.showTabCount) await updateManagedGroupTitles(tab.windowId, settings);
        await requestAutomaticGroupSort(tab.groupId, tab.windowId, settings, currentGroup);
        return;
      }
    }
    await groupTabsForTarget(tab.windowId, resolved, settings, { waitForMetadata: false, automatic: true });
  } catch (error) {
    console.warn("Could not apply new-tab grouping policy", error);
  } finally {
    if (tab.status === "complete" && !keepPendingForNewTabPage) {
      await clearPendingNewTab(tabId).catch((error) => console.warn("Could not clear pending tab state", error));
    }
    automaticGroupingInProgress.delete(tabId);
  }
}

async function recordTabOpened(tabId, url = null) {
  await ensureMetadata();
  const saved = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder", "tabOpenUrl", "tabLastActiveAt", "nextTabOrder"]);
  const order = saved.tabOpenOrder ?? {};
  const recent = saved.tabRecentOrder ?? {};
  const openUrl = saved.tabOpenUrl ?? {};
  const lastActiveAt = saved.tabLastActiveAt ?? {};
  let next = Number(saved.nextTabOrder) || 0;
  if (order[tabId] === undefined) {
    next += 1;
    order[tabId] = next;
    recent[tabId] = next;
  }
  if (lastActiveAt[tabId] === undefined) lastActiveAt[tabId] = Date.now();
  if (url) openUrl[tabId] = url;
  await chrome.storage.local.set({ tabOpenOrder: order, tabRecentOrder: recent, tabOpenUrl: openUrl, tabLastActiveAt: lastActiveAt, nextTabOrder: next });
}

async function recordTabActivated(tabId) {
  await ensureMetadata();
  const saved = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder", "tabLastActiveAt", "nextTabRecentOrder"]);
  const order = saved.tabOpenOrder ?? {};
  const recent = saved.tabRecentOrder ?? {};
  const lastActiveAt = saved.tabLastActiveAt ?? {};
  const next = (Number(saved.nextTabRecentOrder) || 0) + 1;
  recent[tabId] = next;
  lastActiveAt[tabId] = Date.now();
  await chrome.storage.local.set({ tabOpenOrder: order, tabRecentOrder: recent, tabLastActiveAt: lastActiveAt, nextTabRecentOrder: next });
}

function enqueueWindowGrouping(windowId, task) {
  const prev = windowGroupingQueues.get(windowId) ?? Promise.resolve();
  const run = prev.then(task);
  const tail = run.then(
    () => { if (windowGroupingQueues.get(windowId) === tail) windowGroupingQueues.delete(windowId); },
    () => { if (windowGroupingQueues.get(windowId) === tail) windowGroupingQueues.delete(windowId); }
  );
  windowGroupingQueues.set(windowId, tail);
  return run;
}

function groupMatchesTarget(group, target) {
  const base = stripTabCountSuffix(group?.title ?? "").trim();
  if (!base || !target) return false;
  if (base === target.baseTitle || base === target.key) return true;
  if (target.isCustom) return false;
  const lower = base.toLowerCase();
  const shortTitle = formatGroupTitle(target.key, { titleStyle: "short", isCustom: false }).toLowerCase();
  return lower === String(target.baseTitle ?? "").toLowerCase()
    || lower === String(target.key ?? "").toLowerCase()
    || lower === shortTitle;
}

function pickPrimaryMatchingGroup(matchingGroups, tabs, incomingTabIds = null) {
  if (!matchingGroups.length) return undefined;
  if (matchingGroups.length === 1) return matchingGroups[0];
  const incoming = incomingTabIds instanceof Set ? incomingTabIds : null;
  const stats = new Map();
  for (const group of matchingGroups) {
    const groupTabs = tabs.filter((tab) => tab.groupId === group.id && !tab.pinned);
    const hasPreExisting = incoming ? groupTabs.some((tab) => !incoming.has(tab.id)) : true;
    const firstIndex = groupTabs.length ? Math.min(...groupTabs.map((tab) => tab.index)) : Number.MAX_SAFE_INTEGER;
    stats.set(group.id, { hasPreExisting, count: groupTabs.length, firstIndex });
  }
  return [...matchingGroups].sort((a, b) => {
    const sa = stats.get(a.id);
    const sb = stats.get(b.id);
    if (sa.hasPreExisting !== sb.hasPreExisting) return sa.hasPreExisting ? -1 : 1;
    if (sa.count !== sb.count) return sb.count - sa.count;
    if (sa.firstIndex !== sb.firstIndex) return sa.firstIndex - sb.firstIndex;
    return a.id - b.id;
  })[0];
}

async function groupTabsForTarget(windowId, target, settings = null, {
  waitForMetadata = true,
  automatic = false,
  ignoreMinThreshold = false,
  skipManagedWrite = false,
  protectManualGroups = null,
  incomingTabIds = null
} = {}) {
  return enqueueWindowGrouping(windowId, async () => {
    if (waitForMetadata) await metadataQueue;
    settings ??= await loadSettings();
    const [tabs, groups] = await Promise.all([
      chrome.tabs.query({ windowId }),
      chrome.tabGroups.query({ windowId })
    ]);

    const matchingGroups = groups.filter((group) => groupMatchesTarget(group, target));
    const existingGroup = pickPrimaryMatchingGroup(matchingGroups, tabs, incomingTabIds);
    const matchingGroupIds = new Set(matchingGroups.map((group) => group.id));

    const shouldProtectManual = protectManualGroups ?? (automatic || settings.protectManualGroups);
    const unmanagedGroupIds = shouldProtectManual
      ? new Set(groups.filter((group) => !isManagedGroup(group, settings) && !matchingGroupIds.has(group.id)).map((group) => group.id))
      : new Set();

    const matchingTabs = tabs.filter((tab) => {
      if (tab.pinned || tab.id === undefined) return false;
      if (tab.groupId >= 0 && unmanagedGroupIds.has(tab.groupId)) return false;
      const resolved = resolveGroupTarget(tab, settings);
      return resolved && resolved.key === target.key;
    });
    if (matchingTabs.length === 0) return null;

    if (!ignoreMinThreshold && !existingGroup && matchingTabs.length < settings.minTabsPerGroup) {
      return null;
    }

    const groupId = existingGroup
      ? await withTabEditRetry(() => chrome.tabs.group({ tabIds: matchingTabs.map((tab) => tab.id), groupId: existingGroup.id }))
      : await withTabEditRetry(() => chrome.tabs.group({ tabIds: matchingTabs.map((tab) => tab.id), createProperties: { windowId } }));

    const displayTitle = formatGroupTitle(target.key, {
      titleStyle: settings.titleStyle,
      isCustom: target.isCustom,
      tabCount: matchingTabs.length,
      showTabCount: settings.showTabCount
    });
    const customRuleColor = target.isCustom
      ? (settings.customGroups ?? []).find((c) => c.name?.trim() === target.key)?.color ?? null
      : null;
    const resolvedColor = resolveGroupColor(target.key, target.baseTitle, settings, customRuleColor, existingGroup?.color ?? null);
    await withTabEditRetry(() => chrome.tabGroups.update(groupId, { title: displayTitle, color: resolvedColor }));

    if (automatic) await requestAutomaticGroupSort(groupId, windowId, settings, null);
    else await sortGroup(groupId, settings);

    if (!skipManagedWrite) {
      const savedManaged = await chrome.storage.local.get("managedDomains");
      const managedDomains = new Set(savedManaged.managedDomains ?? settings.managedDomains);
      managedDomains.add(target.key);
      managedDomains.add(target.baseTitle);
      await chrome.storage.local.set({ managedDomains: [...managedDomains] });
    }
    return groupId;
  });
}

function resolveManagedGroupIdentity(group, groupTabs, settings) {
  const stripped = stripTabCountSuffix(group.title ?? "");
  const resolvedTargets = groupTabs
    .map((tab) => resolveGroupTarget(tab, settings))
    .filter(Boolean);
  if (!resolvedTargets.length) return null;
  const exactMatch = resolvedTargets.find((t) => t.baseTitle === stripped || t.key === stripped);
  if (exactMatch) return exactMatch;
  const counts = new Map();
  let best = resolvedTargets[0];
  let bestCount = 0;
  for (const target of resolvedTargets) {
    const next = (counts.get(target.key) ?? 0) + 1;
    counts.set(target.key, next);
    if (next > bestCount) {
      bestCount = next;
      best = target;
    }
  }
  return best;
}

async function updateManagedGroupTitles(windowId, settings = null) {
  settings ??= await loadSettings();
  const [groups, tabs] = await Promise.all([
    chrome.tabGroups.query({ windowId }),
    chrome.tabs.query({ windowId })
  ]);
  for (const group of groups) {
    if (!isManagedGroup(group, settings)) continue;
    const groupTabs = tabs.filter((tab) => tab.groupId === group.id && !tab.pinned);
    if (!groupTabs.length) continue;
    const sample = resolveManagedGroupIdentity(group, groupTabs, settings);
    const baseKey = sample ? sample.key : stripTabCountSuffix(group.title);
    const isCustom = sample ? sample.isCustom : false;
    const nextTitle = formatGroupTitle(baseKey, {
      titleStyle: settings.titleStyle,
      isCustom,
      tabCount: groupTabs.length,
      showTabCount: settings.showTabCount
    });
    const customRuleColor = isCustom
      ? (settings.customGroups ?? []).find((c) => c.name?.trim() === baseKey)?.color ?? null
      : null;
    const nextColor = resolveGroupColor(baseKey, stripTabCountSuffix(group.title), settings, customRuleColor, group.color);
    if (group.title !== nextTitle || group.color !== nextColor) {
      await withTabEditRetry(() => chrome.tabGroups.update(group.id, { title: nextTitle, color: nextColor }));
    }
  }
}

async function cleanupSmallGroups(windowId, settings = null) {
  settings ??= await loadSettings();
  const [groups, tabs] = await Promise.all([
    chrome.tabGroups.query({ windowId }),
    chrome.tabs.query({ windowId })
  ]);
  if (settings.autoUngroupBelowMin && settings.minTabsPerGroup > 1) {
    for (const group of groups) {
      if (!isManagedGroup(group, settings)) continue;
      const groupTabs = tabs.filter((tab) => tab.groupId === group.id && !tab.pinned && tab.id !== undefined);
      if (groupTabs.length > 0 && groupTabs.length < settings.minTabsPerGroup) {
        await withTabEditRetry(() => chrome.tabs.ungroup(groupTabs.map((tab) => tab.id)));
      }
    }
  }
  if (settings.showTabCount) {
    await updateManagedGroupTitles(windowId, settings);
  }
}

function scheduleNavigationRegroup(tabId) {
  const existing = scheduledNavRegroups.get(tabId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(async () => {
    scheduledNavRegroups.delete(tabId);
    await handleSameTabNavigationRegroup(tabId).catch((error) => console.warn("Could not regroup navigated tab", error));
  }, 350);
  scheduledNavRegroups.set(tabId, timer);
}

async function handleSameTabNavigationRegroup(tabId) {
  if (startupRestoreInProgress || startupRestoredTabIds.has(tabId)) return;
  if (await isPendingNewTab(tabId)) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.id === undefined || tab.windowId === undefined || tab.pinned) return;
  if (await hasSessionWindowFlag("workspaceRestoreWindowIds", tab.windowId)) return;
  if (await hasSessionWindowFlag("undoInProgressWindowIds", tab.windowId)) return;
  if (tab.status !== "complete") return;

  const settings = await loadSettings();
  if (!settings.regroupOnNavigation || isAutoGroupingPaused(settings)) return;

  let currentGroup = null;
  if (tab.groupId >= 0) {
    currentGroup = await chrome.tabGroups.get(tab.groupId).catch(() => null);
    // Respect manually-created user groups that are not managed by the extension.
    if (currentGroup && !isManagedGroup(currentGroup, settings)) return;
  }

  const resolved = resolveGroupTarget(tab, settings);
  if (!resolved) {
    if (tab.groupId >= 0) {
      await withTabEditRetry(() => chrome.tabs.ungroup([tab.id]));
      await cleanupSmallGroups(tab.windowId, settings);
    }
    return;
  }

  const currentBase = stripTabCountSuffix(currentGroup?.title ?? "");
  if (currentGroup && (currentBase === resolved.baseTitle || currentBase === resolved.key)) return;

  const windowTabs = await chrome.tabs.query({ windowId: tab.windowId });
  const matchingTabs = windowTabs.filter((item) => {
    if (item.pinned || item.id === undefined) return false;
    const itemTarget = resolveGroupTarget(item, settings);
    return itemTarget && itemTarget.key === resolved.key;
  });
  const groups = await chrome.tabGroups.query({ windowId: tab.windowId });
  const existingTargetGroup = groups.find((group) => groupMatchesTarget(group, resolved));

  if (!existingTargetGroup && matchingTabs.length < settings.minTabsPerGroup) {
    if (tab.groupId >= 0) {
      await withTabEditRetry(() => chrome.tabs.ungroup([tab.id]));
      await cleanupSmallGroups(tab.windowId, settings);
    }
    return;
  }

  await groupTabsForTarget(tab.windowId, resolved, settings, { waitForMetadata: false, automatic: true });
  await cleanupSmallGroups(tab.windowId, settings);
}

async function saveUndoSnapshot(windowId, action) {
  if (!chrome.storage.session) return;
  try {
    const [tabs, groups] = await Promise.all([
      chrome.tabs.query({ windowId }),
      chrome.tabGroups.query({ windowId })
    ]);
    const saved = await chrome.storage.session.get(["undoStacks", "undoSnapshots"]);
    const undoStacks = saved.undoStacks ?? {};
    const existingStack = Array.isArray(undoStacks[windowId])
      ? [...undoStacks[windowId]]
      : saved.undoSnapshots?.[windowId]
        ? [saved.undoSnapshots[windowId]]
        : [];
    existingStack.push({
      windowId,
      action,
      savedAt: Date.now(),
      groups: groups.map((group) => ({
        id: group.id,
        title: group.title ?? "",
        color: group.color ?? "grey",
        collapsed: Boolean(group.collapsed)
      })),
      tabs: tabs
        .filter((tab) => tab.id !== undefined)
        .sort((a, b) => a.index - b.index)
        .map((tab) => ({
          id: tab.id,
          index: tab.index,
          pinned: Boolean(tab.pinned),
          groupId: tab.groupId
        }))
    });
    undoStacks[windowId] = existingStack.slice(-MAX_UNDO_DEPTH);
    await chrome.storage.session.set({ undoStacks });
  } catch (error) {
    console.warn("Could not save undo snapshot", error);
  }
}

async function getUndoStack(windowId) {
  if (!chrome.storage.session) return [];
  try {
    const saved = await chrome.storage.session.get(["undoStacks", "undoSnapshots"]);
    if (Array.isArray(saved.undoStacks?.[windowId])) return saved.undoStacks[windowId];
    if (saved.undoSnapshots?.[windowId]) return [saved.undoSnapshots[windowId]];
    return [];
  } catch {
    return [];
  }
}

async function getUndoSnapshot(windowId) {
  const stack = await getUndoStack(windowId);
  return stack.length ? stack[stack.length - 1] : null;
}

async function undoLastWindowAction(windowId) {
  const stack = await getUndoStack(windowId);
  const snapshot = stack.pop();
  if (!snapshot) throw new Error("Nothing to undo in this window.");

  await setSessionWindowFlag("undoInProgressWindowIds", windowId, true);
  try {
    const currentTabs = await chrome.tabs.query({ windowId });
    const liveById = new Map(currentTabs.filter((t) => t.id !== undefined).map((t) => [t.id, t]));
    const groupedLiveIds = currentTabs
      .filter((tab) => !tab.pinned && tab.groupId >= 0 && tab.id !== undefined)
      .map((tab) => tab.id);
    if (groupedLiveIds.length) {
      await withTabEditRetry(() => chrome.tabs.ungroup(groupedLiveIds));
    }

    const groupMetaById = new Map((snapshot.groups ?? []).map((group) => [group.id, group]));
    const tabsBySavedGroup = new Map();
    for (const savedTab of snapshot.tabs ?? []) {
      const live = liveById.get(savedTab.id);
      if (!live || live.pinned) continue;
      if (savedTab.groupId >= 0 && groupMetaById.has(savedTab.groupId)) {
        const list = tabsBySavedGroup.get(savedTab.groupId) ?? [];
        list.push(savedTab.id);
        tabsBySavedGroup.set(savedTab.groupId, list);
      }
    }

    const pinnedCount = currentTabs.filter((tab) => tab.pinned).length;
    let targetIndex = pinnedCount;
    for (const savedTab of snapshot.tabs ?? []) {
      const live = liveById.get(savedTab.id);
      if (!live || live.pinned) continue;
      await withTabEditRetry(() => chrome.tabs.move(live.id, { windowId, index: targetIndex })).catch(() => {});
      targetIndex += 1;
    }

    for (const savedGroup of snapshot.groups ?? []) {
      const tabIds = tabsBySavedGroup.get(savedGroup.id) ?? [];
      if (!tabIds.length) continue;
      const newGroupId = await withTabEditRetry(() => chrome.tabs.group({ tabIds, createProperties: { windowId } }));
      await withTabEditRetry(() => chrome.tabGroups.update(newGroupId, {
        title: savedGroup.title,
        color: GROUP_COLORS.includes(savedGroup.color) ? savedGroup.color : "grey",
        collapsed: Boolean(savedGroup.collapsed)
      }));
    }

    if (chrome.storage.session) {
      const saved = await chrome.storage.session.get(["undoStacks", "undoSnapshots"]);
      const undoStacks = saved.undoStacks ?? {};
      if (stack.length) undoStacks[windowId] = stack;
      else delete undoStacks[windowId];
      const updates = { undoStacks };
      if (saved.undoSnapshots?.[windowId]) {
        const undoSnapshots = { ...saved.undoSnapshots };
        delete undoSnapshots[windowId];
        updates.undoSnapshots = undoSnapshots;
      }
      await chrome.storage.session.set(updates);
    }
    return { action: snapshot.action, remaining: stack.length };
  } finally {
    await setSessionWindowFlag("undoInProgressWindowIds", windowId, false);
  }
}

async function ungroupWindow(windowId, { recordUndo = true } = {}) {
  const tabs = await chrome.tabs.query({ windowId });
  const groupedIds = tabs
    .filter((tab) => !tab.pinned && tab.groupId >= 0 && tab.id !== undefined)
    .map((tab) => tab.id);
  if (!groupedIds.length) return { ungrouped: 0 };
  if (recordUndo) await saveUndoSnapshot(windowId, "ungroup");
  await withTabEditRetry(() => chrome.tabs.ungroup(groupedIds));
  return { ungrouped: groupedIds.length };
}

async function toggleCollapseWindow(windowId) {
  const groups = await chrome.tabGroups.query({ windowId });
  if (!groups.length) return { count: 0, collapsed: false };
  const shouldCollapse = groups.some((group) => !group.collapsed);
  await Promise.all(groups.map((group) =>
    withTabEditRetry(() => chrome.tabGroups.update(group.id, { collapsed: shouldCollapse }))
  ));
  return { count: groups.length, collapsed: shouldCollapse };
}

function isSleepExcludedTab(tab, excludeDomains = []) {
  const host = domainFor(tab);
  if (!host) return false;
  return excludeDomains.some((rule) => ruleMatches(host, rule));
}

async function sleepInactiveTabs(windowId, { excludeDomains = null } = {}) {
  const settings = excludeDomains === null ? await loadSettings() : null;
  const protectedDomains = excludeDomains ?? settings.autoSleepExcludeDomains ?? [];
  const [tabs, groups] = await Promise.all([
    chrome.tabs.query({ windowId }),
    chrome.tabGroups.query({ windowId })
  ]);
  const activeTab = tabs.find((tab) => tab.active);
  const activeGroupId = activeTab?.groupId ?? -1;
  const collapsedGroupIds = new Set(groups.filter((g) => g.collapsed).map((g) => g.id));

  const candidates = tabs.filter((tab) => {
    if (tab.id === undefined || tab.active || tab.pinned || tab.audible || tab.discarded) return false;
    if (tab.autoDiscardable === false) return false;
    if (activeGroupId >= 0 && tab.groupId === activeGroupId && !collapsedGroupIds.has(tab.groupId)) return false;
    if (isSleepExcludedTab(tab, protectedDomains)) return false;
    return true;
  });

  let slept = 0;
  for (const tab of candidates) {
    try {
      const discarded = await chrome.tabs.discard(tab.id);
      if (discarded) slept += 1;
    } catch {
      // Some browser-internal or protected tabs cannot be discarded; skip cleanly.
    }
  }
  return { slept };
}

async function sleepGroupTabs(groupId, { excludeDomains = null } = {}) {
  const settings = excludeDomains === null ? await loadSettings() : null;
  const protectedDomains = excludeDomains ?? settings.autoSleepExcludeDomains ?? [];
  const tabs = await chrome.tabs.query({ groupId });
  let slept = 0;
  for (const tab of tabs) {
    if (tab.id === undefined || tab.active || tab.pinned || tab.audible || tab.discarded) continue;
    if (tab.autoDiscardable === false) continue;
    if (isSleepExcludedTab(tab, protectedDomains)) continue;
    try {
      const discarded = await chrome.tabs.discard(tab.id);
      if (discarded) slept += 1;
    } catch {
      // Skip protected tabs.
    }
  }
  return { slept };
}

async function runAutoSleepSweep(now = Date.now()) {
  const settings = await loadSettings();
  if (!settings.autoSleepMinutes || settings.autoSleepMinutes <= 0) return { slept: 0 };
  const cutoff = now - settings.autoSleepMinutes * 60 * 1000;
  const [windows, stored] = await Promise.all([
    chrome.windows.getAll({ windowTypes: ["normal"] }),
    chrome.storage.local.get("tabLastActiveAt")
  ]);
  const lastActiveAt = stored.tabLastActiveAt ?? {};
  let totalSlept = 0;

  for (const win of windows) {
    if (win.id === undefined) continue;
    const tabs = await chrome.tabs.query({ windowId: win.id });
    const activeTab = tabs.find((tab) => tab.active);
    const activeGroupId = activeTab?.groupId ?? -1;

    for (const tab of tabs) {
      if (tab.id === undefined || tab.active || tab.pinned || tab.audible || tab.discarded) continue;
      if (tab.autoDiscardable === false) continue;
      if (settings.autoSleepProtectActiveGroup && activeGroupId >= 0 && tab.groupId === activeGroupId) continue;
      if (isSleepExcludedTab(tab, settings.autoSleepExcludeDomains)) continue;
      const lastSeen = Number(lastActiveAt[tab.id]) || Number(tab.lastAccessed) || now;
      if (lastSeen > cutoff) continue;
      try {
        const discarded = await chrome.tabs.discard(tab.id);
        if (discarded) totalSlept += 1;
      } catch {
        // Skip non-discardable tabs.
      }
    }
  }
  return { slept: totalSlept };
}

async function captureWindowSnapshotData(windowId) {
  const [tabs, groups] = await Promise.all([
    chrome.tabs.query({ windowId }),
    chrome.tabGroups.query({ windowId })
  ]);
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const supportedTabs = tabs
    .filter((tab) => isHttpUrl(tab.url || tab.pendingUrl))
    .sort((a, b) => a.index - b.index);
  const savedGroups = new Map();
  const savedTabs = supportedTabs.map((tab, index) => {
    const group = tab.groupId >= 0 ? groupById.get(tab.groupId) : null;
    const groupKey = group ? String(group.id) : null;
    if (group && !savedGroups.has(groupKey)) {
      savedGroups.set(groupKey, {
        key: groupKey,
        title: group.title ?? "",
        color: group.color ?? "grey",
        collapsed: Boolean(group.collapsed),
        firstIndex: index
      });
    }
    return {
      url: tab.url || tab.pendingUrl,
      title: String(tab.title ?? "").slice(0, 200),
      pinned: Boolean(tab.pinned),
      active: Boolean(tab.active),
      groupKey
    };
  });
  return {
    tabs: savedTabs,
    groups: [...savedGroups.values()],
    skipped: tabs.length - supportedTabs.length
  };
}

async function captureRollingSnapshot({ force = false } = {}) {
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
  const capturedWindows = [];
  let totalTabs = 0;
  for (const win of windows) {
    if (win.id === undefined || win.incognito) continue;
    const snap = await captureWindowSnapshotData(win.id);
    if (!snap.tabs.length) continue;
    capturedWindows.push(snap);
    totalTabs += snap.tabs.length;
  }
  if (!capturedWindows.length) return { saved: false, reason: "No restorable tabs open." };

  const signature = JSON.stringify(capturedWindows.map((w) => ({
    tabs: w.tabs.map((t) => [t.url, t.pinned, t.groupKey]),
    groups: w.groups.map((g) => [g.title, g.color, g.collapsed])
  })));
  const stored = await chrome.storage.local.get("autoSnapshots");
  const snapshots = Array.isArray(stored.autoSnapshots) ? stored.autoSnapshots : [];
  if (!force && snapshots.length && snapshots[0].signature === signature) {
    return { saved: false, unchanged: true };
  }

  const entry = {
    id: `snap-${Date.now()}`,
    savedAt: Date.now(),
    windowCount: capturedWindows.length,
    tabCount: totalTabs,
    signature,
    windows: capturedWindows
  };
  const next = [entry, ...snapshots].slice(0, MAX_AUTO_SNAPSHOTS);
  await chrome.storage.local.set({ autoSnapshots: next });
  return { saved: true, snapshot: entry };
}

async function restoreAutoSnapshot(snapshotId) {
  const stored = await chrome.storage.local.get("autoSnapshots");
  const snapshots = Array.isArray(stored.autoSnapshots) ? stored.autoSnapshots : [];
  const snapshot = snapshots.find((item) => item.id === snapshotId);
  if (!snapshot || !snapshot.windows?.length) {
    throw new Error("Auto-snapshot not found or empty.");
  }
  let restoredWindows = 0;
  for (const winData of snapshot.windows) {
    await restoreWorkspace({ name: "Auto-snapshot", ...winData }, { sleepInactive: true });
    restoredWindows += 1;
  }
  return { windows: restoredWindows, tabs: snapshot.tabCount };
}

async function ensureAlarms() {
  if (!chrome.alarms) return;
  const settings = await loadSettings();
  if (settings.autoSleepMinutes > 0) {
    await chrome.alarms.create(ALARM_AUTO_SLEEP, { periodInMinutes: 5 });
  } else {
    await chrome.alarms.clear(ALARM_AUTO_SLEEP);
  }
  if (settings.autoSnapshotEnabled) {
    await chrome.alarms.create(ALARM_AUTO_SNAPSHOT, { periodInMinutes: 30 });
  } else {
    await chrome.alarms.clear(ALARM_AUTO_SNAPSHOT);
  }
}

async function groupWindow(windowId, { recordUndo = true } = {}) {
  if (recordUndo) await saveUndoSnapshot(windowId, "group");
  const settings = await loadSettings();
  const [tabs, windowGroups] = await Promise.all([
    chrome.tabs.query({ windowId }),
    chrome.tabGroups.query({ windowId })
  ]);
  const managedGroupIds = new Set(windowGroups
    .filter((group) => isManagedGroup(group, settings))
    .map((group) => group.id));
  const unmanagedGroupIds = settings.protectManualGroups
    ? new Set(windowGroups.filter((group) => !isManagedGroup(group, settings)).map((group) => group.id))
    : new Set();
  const existingGroupBases = new Set(windowGroups.map((group) => stripTabCountSuffix(group.title)));

  const targetBuckets = new Map();
  const excludedTabIds = [];

  for (const tab of tabs) {
    if (tab.pinned || tab.id === undefined) continue;
    if (tab.groupId >= 0 && unmanagedGroupIds.has(tab.groupId)) continue;
    const host = domainFor(tab, { includePortForLocalhost: settings.includePortForLocalhost });
    if (!host) continue;
    const resolved = resolveGroupTarget(tab, settings);
    if (!resolved) {
      excludedTabIds.push(tab.id);
    } else {
      const entry = targetBuckets.get(resolved.key) ?? { target: resolved, count: 0 };
      entry.count += 1;
      targetBuckets.set(resolved.key, entry);
    }
  }

  if (excludedTabIds.length) {
    const ungroupIds = tabs
      .filter((tab) => excludedTabIds.includes(tab.id) && tab.groupId >= 0 && managedGroupIds.has(tab.groupId))
      .map((tab) => tab.id);
    if (ungroupIds.length) await withTabEditRetry(() => chrome.tabs.ungroup(ungroupIds));
  }

  let groupedCount = 0;
  const newlyManaged = new Set();
  for (const { target, count } of targetBuckets.values()) {
    const hasExisting = existingGroupBases.has(target.baseTitle) || existingGroupBases.has(target.key);
    if (!hasExisting && count < settings.minTabsPerGroup) continue;
    const groupId = await groupTabsForTarget(windowId, target, settings, {
      skipManagedWrite: true,
      protectManualGroups: settings.protectManualGroups
    });
    if (groupId !== null) {
      groupedCount += 1;
      newlyManaged.add(target.key);
      newlyManaged.add(target.baseTitle);
    }
  }
  if (newlyManaged.size) {
    const savedManaged = await chrome.storage.local.get("managedDomains");
    const managedDomains = new Set([...(savedManaged.managedDomains ?? settings.managedDomains), ...newlyManaged]);
    await chrome.storage.local.set({ managedDomains: [...managedDomains] });
    settings.managedDomains = [...managedDomains];
  }
  await cleanupSmallGroups(windowId, settings);
  await arrangeGroupsInWindow(windowId, settings);
  return groupedCount;
}

async function arrangeGroupsInWindow(windowId, settings = null) {
  settings ??= await loadSettings();
  if (settings.groupOrderMode === "manual" && settings.ungroupedPosition === "keep") return;

  const [tabs, groups, metadata] = await Promise.all([
    chrome.tabs.query({ windowId }),
    chrome.tabGroups.query({ windowId }),
    chrome.storage.local.get(["tabRecentOrder"])
  ]);
  if (!groups.length) return;

  const recent = metadata.tabRecentOrder ?? {};
  const pinnedCount = tabs.filter((tab) => tab.pinned).length;
  const ungroupedTabs = tabs
    .filter((tab) => !tab.pinned && tab.groupId < 0 && tab.id !== undefined)
    .sort((a, b) => a.index - b.index);

  const entries = groups.map((group) => {
    const groupTabs = tabs.filter((tab) => tab.groupId === group.id && !tab.pinned);
    const firstIndex = groupTabs.length ? Math.min(...groupTabs.map((t) => t.index)) : Number.MAX_SAFE_INTEGER;
    const latestRecent = groupTabs.length ? Math.max(...groupTabs.map((t) => Number(recent[t.id]) || 0)) : 0;
    return {
      id: group.id,
      title: group.title ?? "",
      size: groupTabs.length,
      firstIndex,
      latestRecent
    };
  }).filter((entry) => entry.size > 0);

  if (!entries.length) return;
  const sortedEntries = settings.groupOrderMode === "manual"
    ? [...entries].sort((a, b) => a.firstIndex - b.firstIndex)
    : [...entries].sort((a, b) => compareGroupEntries(a, b, settings.groupOrderMode));

  let cursor = pinnedCount;
  if (settings.ungroupedPosition === "start") {
    for (const tab of ungroupedTabs) {
      await withTabEditRetry(() => chrome.tabs.move(tab.id, { windowId, index: cursor })).catch(() => {});
      cursor += 1;
    }
  }

  for (const entry of sortedEntries) {
    await withTabEditRetry(() => chrome.tabGroups.move(entry.id, { windowId, index: cursor })).catch(() => {});
    cursor += entry.size;
  }

  if (settings.ungroupedPosition === "end") {
    for (const tab of ungroupedTabs) {
      await withTabEditRetry(() => chrome.tabs.move(tab.id, { windowId, index: -1 })).catch(() => {});
    }
  }
}

async function applyAutoCollapse(windowId, activeGroupId, settings = null) {
  settings ??= await loadSettings();
  if (!settings.autoCollapseInactive) return;
  const [groups, tabs] = await Promise.all([
    chrome.tabGroups.query({ windowId }),
    chrome.tabs.query({ windowId })
  ]);
  for (const group of groups) {
    if (group.id === activeGroupId) {
      if (group.collapsed) {
        await withTabEditRetry(() => chrome.tabGroups.update(group.id, { collapsed: false })).catch(() => {});
      }
      continue;
    }
    if (group.collapsed) continue;
    const customRule = customGroupForTitle(group.title, settings);
    if (customRule?.keepExpandedInFocusMode) continue;
    if (settings.keepAudibleGroupsExpanded) {
      const hasAudible = tabs.some((tab) => tab.groupId === group.id && tab.audible);
      if (hasAudible) continue;
    }
    await withTabEditRetry(() => chrome.tabGroups.update(group.id, { collapsed: true })).catch(() => {});
  }
}

async function applyRulesToAllWindows() {
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
  let totalGroups = 0;
  for (const win of windows) {
    if (win.id === undefined) continue;
    totalGroups += await groupWindow(win.id);
  }
  await refreshWindowBadge();
  return { windows: windows.length, groups: totalGroups };
}

async function consolidateDomainsIntoWindow(targetWindowId) {
  const settings = await loadSettings();
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
  const targetTabs = await chrome.tabs.query({ windowId: targetWindowId });
  const targetKeys = new Set();
  for (const tab of targetTabs) {
    if (tab.pinned) continue;
    const resolved = resolveGroupTarget(tab, settings);
    if (resolved) targetKeys.add(resolved.key);
  }
  if (!targetKeys.size) return { moved: 0, groups: 0 };

  await saveUndoSnapshot(targetWindowId, "consolidate");
  let moved = 0;
  for (const win of windows) {
    if (win.id === undefined || win.id === targetWindowId || win.incognito) continue;
    const otherTabs = await chrome.tabs.query({ windowId: win.id });
    for (const tab of otherTabs) {
      if (tab.pinned || tab.id === undefined) continue;
      const resolved = resolveGroupTarget(tab, settings);
      if (resolved && targetKeys.has(resolved.key)) {
        try {
          await withTabEditRetry(() => chrome.tabs.move(tab.id, { windowId: targetWindowId, index: -1 }));
          moved += 1;
        } catch {
          // Skip tabs that cannot move.
        }
      }
    }
  }
  const groups = await groupWindow(targetWindowId, { recordUndo: false });
  await refreshWindowBadge(targetWindowId);
  return { moved, groups };
}

async function mergeAllWindowsInto(targetWindowId) {
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
  await saveUndoSnapshot(targetWindowId, "merge-windows");
  let moved = 0;
  for (const win of windows) {
    if (win.id === undefined || win.id === targetWindowId || win.incognito) continue;
    const otherTabs = (await chrome.tabs.query({ windowId: win.id })).sort((a, b) => a.index - b.index);
    for (const tab of otherTabs) {
      if (tab.id === undefined) continue;
      try {
        await withTabEditRetry(() => chrome.tabs.move(tab.id, { windowId: targetWindowId, index: -1 }));
        if (tab.pinned) await chrome.tabs.update(tab.id, { pinned: true }).catch(() => {});
        moved += 1;
      } catch {
        // Skip tabs that cannot move.
      }
    }
  }
  const groups = await groupWindow(targetWindowId, { recordUndo: false });
  await refreshWindowBadge(targetWindowId);
  return { moved, groups };
}

async function saveGroupAsWorkspace(groupId, customName = null) {
  const group = await chrome.tabGroups.get(groupId).catch(() => null);
  if (!group) throw new Error("Tab group not found.");
  const tabs = (await chrome.tabs.query({ groupId })).sort((a, b) => a.index - b.index);
  const webTabs = tabs.filter((tab) => isHttpUrl(tab.url || tab.pendingUrl));
  if (!webTabs.length) throw new Error("This group has no restorable web tabs.");

  const baseName = (customName || stripTabCountSuffix(group.title) || "Group").trim().slice(0, 50);
  const { savedWorkspaces = [] } = await chrome.storage.local.get("savedWorkspaces");
  const workspaces = Array.isArray(savedWorkspaces) ? [...savedWorkspaces] : [];
  let name = baseName;
  let suffix = 2;
  while (workspaces.some((ws) => ws.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    name = `${baseName} (${suffix})`;
    suffix += 1;
  }

  const groupKey = String(group.id);
  const snapshot = {
    id: crypto.randomUUID(),
    name,
    savedAt: Date.now(),
    tabs: webTabs.map((tab) => ({
      url: tab.url || tab.pendingUrl,
      title: String(tab.title ?? "").slice(0, 200),
      pinned: false,
      active: Boolean(tab.active),
      groupKey
    })),
    groups: [{
      key: groupKey,
      title: stripTabCountSuffix(group.title ?? "") || name,
      color: GROUP_COLORS.includes(group.color) ? group.color : "grey",
      collapsed: false,
      firstIndex: 0
    }],
    skipped: tabs.length - webTabs.length
  };
  workspaces.push(snapshot);
  await chrome.storage.local.set({ savedWorkspaces: workspaces });
  return { name, count: webTabs.length };
}

async function deduplicateGroup(groupId, windowId) {
  const [tabs, metadata] = await Promise.all([
    chrome.tabs.query({ groupId }),
    chrome.storage.local.get("tabOpenOrder")
  ]);
  const order = metadata.tabOpenOrder ?? {};
  const byKey = new Map();
  for (const tab of tabs) {
    if (!tab.url || tab.id === undefined) continue;
    const key = duplicateKeyForUrl(tab.url, "ignore-tracking");
    if (!key) continue;
    const list = byKey.get(key) ?? [];
    list.push(tab);
    byKey.set(key, list);
  }
  const toClose = [];
  for (const copies of byKey.values()) {
    if (copies.length < 2) continue;
    const keeper = selectDuplicateKeeper(copies, windowId, order);
    for (const tab of copies) {
      if (tab.id !== keeper.id) toClose.push(tab.id);
    }
  }
  if (toClose.length) await chrome.tabs.remove(toClose).catch(() => {});
  return { closed: toClose.length };
}

async function applyQuickDomainRule({ action, domain, color = null, windowId = null }) {
  const clean = normalizedRuleDomain(domain);
  if (!clean) throw new Error("Invalid domain.");
  const saved = await chrome.storage.local.get(["domainRules", "domainColors"]);
  if (action === "color") {
    const colors = { ...(saved.domainColors ?? {}) };
    if (color && GROUP_COLORS.includes(color)) colors[clean] = color;
    else delete colors[clean];
    await chrome.storage.local.set({ domainColors: colors });
    await refreshExistingGroups();
    return { action: "color", domain: clean, color };
  }
  const rules = (saved.domainRules ?? []).filter((r) => r.domain !== clean);
  if (action === "exclude" || action === "combine") {
    rules.push({ domain: clean, action });
  }
  await chrome.storage.local.set({ domainRules: rules });
  if (windowId !== null && windowId !== undefined) {
    await groupWindow(windowId, { recordUndo: true });
  } else {
    await refreshExistingGroups();
  }
  return { action, domain: clean };
}

async function refreshExistingGroups() {
  const settings = await loadSettings();
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
  for (const win of windows) {
    if (win.id === undefined) continue;
    await updateManagedGroupTitles(win.id, settings);
  }
}

async function sortAllGroups() {
  const settings = await loadSettings();
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
  for (const win of windows) {
    if (win.id === undefined) continue;
    const groups = await chrome.tabGroups.query({ windowId: win.id });
    for (const group of groups.filter((item) => isManagedGroup(item, settings))) {
      await sortGroup(group.id, settings, group);
    }
  }
}

async function restoreWorkspace(workspace, { targetWindowId = null, sleepInactive = null } = {}) {
  const tabsToRestore = (workspace.tabs ?? []).filter((tab) => isHttpUrl(tab.url));
  if (!tabsToRestore.length) throw new Error("This workspace has no restorable web tabs.");
  const settings = await loadSettings();
  const shouldSleep = sleepInactive === null ? Boolean(settings.restoreWorkspacesSleeping) : Boolean(sleepInactive);

  let windowId;
  const createdNewWindow = targetWindowId === null || targetWindowId === undefined;
  try {
    let placeholder = null;
    if (createdNewWindow) {
      const createdWindow = await chrome.windows.create({
        url: "about:blank",
        focused: true
      });
      windowId = createdWindow.id;
      if (windowId === undefined) throw new Error("Chrome did not create a new window.");
      placeholder = createdWindow.tabs?.[0] ?? (await chrome.tabs.query({ windowId }))[0];
    } else {
      windowId = targetWindowId;
      await saveUndoSnapshot(windowId, "merge-workspace");
    }
    await setSessionWindowFlag("workspaceRestoreWindowIds", windowId, true);

    const createdEntries = [];
    let failedTabs = 0;
    for (let index = 0; index < tabsToRestore.length; index += 1) {
      const savedTab = tabsToRestore[index];
      const createOpts = {
        windowId,
        url: savedTab.url,
        active: false
      };
      if (createdNewWindow) createOpts.index = createdEntries.length + 1;
      try {
        const created = await chrome.tabs.create(createOpts);
        if (created?.id !== undefined) createdEntries.push({ savedTab, created });
        else failedTabs += 1;
      } catch (error) {
        console.warn("Skipping workspace tab that could not be created", savedTab.url, error);
        failedTabs += 1;
      }
    }
    if (!createdEntries.length) {
      throw new Error("Chrome could not restore any tabs from this workspace.");
    }
    if (placeholder?.id !== undefined) await chrome.tabs.remove(placeholder.id).catch(() => {});

    const tabIdByKey = new Map();
    for (const { savedTab, created } of createdEntries) {
      if (savedTab.pinned) continue;
      if (savedTab.groupKey !== null && savedTab.groupKey !== undefined) {
        const ids = tabIdByKey.get(savedTab.groupKey) ?? [];
        ids.push(created.id);
        tabIdByKey.set(savedTab.groupKey, ids);
      }
    }

    for (const { savedTab, created } of createdEntries) {
      if (savedTab.pinned) {
        await chrome.tabs.update(created.id, { pinned: true }).catch(() => {});
      }
    }

    const groups = [...(workspace.groups ?? [])].sort((a, b) => a.firstIndex - b.firstIndex);
    const restoredCollapsedGroups = [];
    const restoredGroupPreferences = {};
    for (const group of groups) {
      const tabIds = tabIdByKey.get(group.key) ?? [];
      if (!tabIds.length) continue;
      const groupId = await withTabEditRetry(() => chrome.tabs.group({ tabIds, createProperties: { windowId } }));
      await withTabEditRetry(() => chrome.tabGroups.update(groupId, {
        title: group.title,
        color: GROUP_COLORS.includes(group.color) ? group.color : "grey"
      }));
      restoredCollapsedGroups.push({ groupId, collapsed: Boolean(group.collapsed) });
      restoredGroupPreferences[groupId] = {
        mode: "manual",
        title: stripTabCountSuffix(group.title ?? ""),
        color: GROUP_COLORS.includes(group.color) ? group.color : "grey"
      };
    }

    if (Object.keys(restoredGroupPreferences).length) {
      const saved = await chrome.storage.local.get("groupSortModes");
      await chrome.storage.local.set({
        groupSortModes: { ...(saved.groupSortModes ?? {}), ...restoredGroupPreferences }
      });
    }

    const activeEntry = createdEntries.find((entry) => entry.savedTab.active) ?? createdEntries[0];
    await chrome.tabs.update(activeEntry.created.id, { active: true }).catch(() => {});
    for (const group of restoredCollapsedGroups) {
      await withTabEditRetry(() => chrome.tabGroups.update(group.groupId, { collapsed: group.collapsed }));
    }

    let slept = 0;
    if (shouldSleep) {
      for (const { savedTab, created } of createdEntries) {
        if (created.id === activeEntry.created.id || savedTab.pinned) continue;
        try {
          const discarded = await chrome.tabs.discard(created.id);
          if (discarded) slept += 1;
        } catch {
          // Ignore tabs not yet discardable.
        }
      }
    }

    return {
      skipped: (workspace.tabs?.length ?? 0) - tabsToRestore.length + failedTabs,
      merged: !createdNewWindow,
      slept
    };
  } catch (error) {
    if (createdNewWindow && windowId !== undefined) await chrome.windows.remove(windowId).catch(() => {});
    throw error;
  } finally {
    if (windowId !== undefined) await setSessionWindowFlag("workspaceRestoreWindowIds", windowId, false);
  }
}

function createMenuItem(properties) {
  return new Promise((resolve, reject) => {
    try {
      chrome.contextMenus.create(properties, () => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve();
      });
    } catch (error) {
      reject(error);
    }
  });
}

let contextMenusQueue = Promise.resolve();

function createContextMenus() {
  contextMenusQueue = contextMenusQueue
    .then(() => rebuildContextMenus())
    .catch((error) => console.warn("Could not rebuild context menus", error));
  return contextMenusQueue;
}

async function rebuildContextMenus() {
  await new Promise((resolve) => chrome.contextMenus.removeAll(resolve));
  let contexts = ["tab"];
  try {
    await createMenuItem({
      id: MENU_ID,
      title: "Group all tabs with this domain",
      contexts
    });
  } catch {
    // Fallback for Chromium browsers older than Chrome 150 without native "tab" context.
    contexts = ["page", "action"];
    await createMenuItem({
      id: MENU_ID,
      title: "Group all tabs with this domain",
      contexts
    }).catch((error) => console.warn("Could not create group context menu", error));
  }

  await createMenuItem({
    id: SORT_GROUP_MENU_ID,
    title: "Sort this group",
    contexts
  }).catch((error) => console.warn("Could not create sort parent context menu", error));

  for (const mode of SORT_MODES) {
    await createMenuItem({
      id: `${SORT_GROUP_ITEM_PREFIX}${mode}`,
      parentId: SORT_GROUP_MENU_ID,
      title: SORT_MODE_LABELS[mode],
      contexts
    }).catch((error) => console.warn(`Could not create sort menu item ${mode}`, error));
  }

  await createMenuItem({
    id: COLOR_MENU_ID,
    title: "Set domain color",
    contexts
  }).catch(() => {});
  for (const color of GROUP_COLORS) {
    await createMenuItem({
      id: `${COLOR_ITEM_PREFIX}${color}`,
      parentId: COLOR_MENU_ID,
      title: color[0].toUpperCase() + color.slice(1),
      contexts
    }).catch(() => {});
  }

  await createMenuItem({
    id: RULES_MENU_ID,
    title: "Domain rules",
    contexts
  }).catch(() => {});
  await createMenuItem({
    id: RULE_EXCLUDE_ID,
    parentId: RULES_MENU_ID,
    title: "Exclude this domain from grouping",
    contexts
  }).catch(() => {});
  await createMenuItem({
    id: RULE_COMBINE_ID,
    parentId: RULES_MENU_ID,
    title: "Combine subdomains of base domain",
    contexts
  }).catch(() => {});

  await createMenuItem({
    id: GROUP_ACTIONS_MENU_ID,
    title: "Group actions",
    contexts
  }).catch(() => {});
  await createMenuItem({
    id: GROUP_ACTION_SLEEP_ID,
    parentId: GROUP_ACTIONS_MENU_ID,
    title: "Sleep tabs in this group",
    contexts
  }).catch(() => {});
  await createMenuItem({
    id: GROUP_ACTION_UNGROUP_ID,
    parentId: GROUP_ACTIONS_MENU_ID,
    title: "Ungroup this group",
    contexts
  }).catch(() => {});
  await createMenuItem({
    id: GROUP_ACTION_SAVE_WS_ID,
    parentId: GROUP_ACTIONS_MENU_ID,
    title: "Save this group as workspace",
    contexts
  }).catch(() => {});
  await createMenuItem({
    id: GROUP_ACTION_DEDUP_ID,
    parentId: GROUP_ACTIONS_MENU_ID,
    title: "Close duplicate tabs in this group",
    contexts
  }).catch(() => {});

  await createMenuItem({
    id: OPEN_SIDEPANEL_MENU_ID,
    title: "Open Tab Dashboard (Side Panel)",
    contexts
  }).catch(() => {});
}

async function handleTabMetadataChangeSort(tab, changeInfo) {
  try {
    const settings = await loadSettings();
    const group = await chrome.tabGroups.get(tab.groupId).catch(() => null);
    if (!group) return;
    const mode = sortModeForGroup(group, settings);
    const shouldSort = (changeInfo.title && mode.startsWith("title-"))
      || (changeInfo.url && mode.startsWith("url-"));
    if (!shouldSort) return;
    await requestAutomaticGroupSort(tab.groupId, tab.windowId, settings, group);
  } catch (error) {
    console.warn("Could not evaluate automatic tab sort", error);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  createContextMenus();
  ensureMetadata();
  ensureNewTabSettings();
  ensureAlarms();
});

chrome.runtime.onStartup.addListener(() => {
  startupRestoreInProgress = true;
  createContextMenus();
  ensureAlarms();
  enqueueMetadata(async () => {
    try {
      const tabs = await chrome.tabs.query({});
      for (const tab of tabs) {
        if (tab.id !== undefined) {
          startupRestoredTabIds.add(tab.id);
          if (tab.status === "complete") releaseStartupTab(tab.id);
        }
      }
      await reconcileRestoredTabs();
    } finally {
      startupRestoreInProgress = false;
    }
  });
});

chrome.windows.onRemoved?.addListener((windowId) => {
  const cleanupTimer = scheduledWindowCleanups.get(windowId);
  if (cleanupTimer) {
    clearTimeout(cleanupTimer);
    scheduledWindowCleanups.delete(windowId);
  }
  const attachEntry = scheduledWindowAttaches.get(windowId);
  if (attachEntry?.timer) {
    clearTimeout(attachEntry.timer);
    scheduledWindowAttaches.delete(windowId);
  }
  workspaceRestoreWindowIds.delete(windowId);
  undoInProgressWindowIds.delete(windowId);
  windowGroupingQueues.delete(windowId);
  enqueueMetadata(async () => {
    await loadActiveGroupState();
    if (activeGroupByWindow.delete(windowId)) await saveActiveGroupState();
    if (!chrome.storage.session) return;
    const saved = await chrome.storage.session.get(["undoSnapshots", "workspaceRestoreWindowIds", "undoInProgressWindowIds"]);
    const updates = {};
    if (saved.undoSnapshots && saved.undoSnapshots[windowId] !== undefined) {
      const next = { ...saved.undoSnapshots };
      delete next[windowId];
      updates.undoSnapshots = next;
    }
    const stackSaved = await chrome.storage.session.get("undoStacks");
    if (stackSaved.undoStacks && stackSaved.undoStacks[windowId] !== undefined) {
      const next = { ...stackSaved.undoStacks };
      delete next[windowId];
      updates.undoStacks = next;
    }
    if ((saved.workspaceRestoreWindowIds ?? []).includes(windowId)) {
      updates.workspaceRestoreWindowIds = saved.workspaceRestoreWindowIds.filter((id) => id !== windowId);
    }
    if ((saved.undoInProgressWindowIds ?? []).includes(windowId)) {
      updates.undoInProgressWindowIds = saved.undoInProgressWindowIds.filter((id) => id !== windowId);
    }
    if (Object.keys(updates).length) await chrome.storage.session.set(updates);
  });
});

chrome.tabs.onReplaced?.addListener((addedTabId, removedTabId) => {
  const wasPending = pendingNewTabIds.delete(removedTabId);
  if (wasPending) pendingNewTabIds.add(addedTabId);
  enqueueMetadata(async () => {
    const saved = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder", "tabOpenUrl", "tabLastActiveAt"]);
    const order = saved.tabOpenOrder ?? {};
    const recent = saved.tabRecentOrder ?? {};
    const openUrl = saved.tabOpenUrl ?? {};
    const lastActiveAt = saved.tabLastActiveAt ?? {};
    if (order[removedTabId] !== undefined) {
      order[addedTabId] = order[removedTabId];
      delete order[removedTabId];
    }
    if (recent[removedTabId] !== undefined) {
      recent[addedTabId] = recent[removedTabId];
      delete recent[removedTabId];
    }
    if (openUrl[removedTabId] !== undefined) {
      openUrl[addedTabId] = openUrl[removedTabId];
      delete openUrl[removedTabId];
    }
    if (lastActiveAt[removedTabId] !== undefined) {
      lastActiveAt[addedTabId] = lastActiveAt[removedTabId];
      delete lastActiveAt[removedTabId];
    }
    await chrome.storage.local.set({ tabOpenOrder: order, tabRecentOrder: recent, tabOpenUrl: openUrl, tabLastActiveAt: lastActiveAt });
    if (wasPending) {
      await clearPendingNewTab(removedTabId);
      await persistPendingNewTab(addedTabId);
    }
  });
});

chrome.tabs.onCreated.addListener((tab) => {
  if (tab.id === undefined) return;
  if (tab.windowId !== undefined) refreshWindowBadge(tab.windowId);
  if (startupRestoreInProgress) {
    startupRestoredTabIds.add(tab.id);
    return;
  }
  if (tab.windowId !== undefined && workspaceRestoreWindowIds.has(tab.windowId)) {
    enqueueMetadata(() => recordTabOpened(tab.id, tab.url ?? tab.pendingUrl ?? null));
    return;
  }
  pendingNewTabIds.add(tab.id);
  enqueueMetadata(async () => {
    await persistPendingNewTab(tab.id);
    await recordTabOpened(tab.id, tab.url ?? tab.pendingUrl ?? null);

    const currentTab = await chrome.tabs.get(tab.id).catch(() => null);
    if (!currentTab || currentTab.windowId === undefined) return;
    await processNewTab(currentTab.id, tab.openerTabId);
  });
});

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  enqueueMetadata(async () => {
    await recordTabActivated(tabId);
    await loadActiveGroupState();
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    const currentGroupId = tab?.groupId ?? -1;
    const previousGroupId = activeGroupByWindow.get(windowId) ?? -1;
    activeGroupByWindow.set(windowId, currentGroupId);

    const settings = await loadSettings();

    // Activating a tab makes its group stale in recent-* modes, but sorting now
    // would yank the clicked tab to the top. Defer until the user leaves.
    if (currentGroupId >= 0) {
      const group = await chrome.tabGroups.get(currentGroupId).catch(() => null);
      if (group && sortModeForGroup(group, settings).startsWith("recent-")) deferredGroupSorts.add(currentGroupId);
    }

    if (previousGroupId >= 0 && previousGroupId !== currentGroupId && deferredGroupSorts.has(previousGroupId)) {
      deferredGroupSorts.delete(previousGroupId);
      if (!startupRestoredTabIds.has(tabId)) {
        const group = await chrome.tabGroups.get(previousGroupId).catch(() => null);
        if (group) scheduleGroupSort(previousGroupId, null, group);
      }
    }
    if (!startupRestoreInProgress
      && !startupRestoredTabIds.has(tabId)
      && !(await hasSessionWindowFlag("workspaceRestoreWindowIds", windowId))
      && !(await hasSessionWindowFlag("undoInProgressWindowIds", windowId))) {
      await applyAutoCollapse(windowId, currentGroupId, settings);
    }
    await saveActiveGroupState();
  });
});

chrome.tabGroups.onRemoved?.addListener((group) => {
  groupCollapsedState.delete(group.id);
  refreshWindowBadge(group.windowId);
  if (deferredGroupSorts.delete(group.id)) saveActiveGroupState();
  enqueueMetadata(async () => {
    const saved = await chrome.storage.local.get("groupSortModes");
    const groupSortModes = saved.groupSortModes ?? {};
    if (groupSortModes[group.id] === undefined) return;
    delete groupSortModes[group.id];
    await chrome.storage.local.set({ groupSortModes });
  });
});

chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
  pendingNewTabIds.delete(tabId);
  const navTimer = scheduledNavRegroups.get(tabId);
  if (navTimer) {
    clearTimeout(navTimer);
    scheduledNavRegroups.delete(tabId);
  }
  if (removeInfo.isWindowClosing) {
    enqueueMetadata(() => clearPendingNewTab(tabId));
    return;
  }
  enqueueMetadata(async () => {
    await clearPendingNewTab(tabId);
    const saved = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder", "tabOpenUrl", "tabLastActiveAt"]);
    const order = saved.tabOpenOrder ?? {};
    const recent = saved.tabRecentOrder ?? {};
    const openUrl = saved.tabOpenUrl ?? {};
    const lastActiveAt = saved.tabLastActiveAt ?? {};
    delete order[tabId];
    delete recent[tabId];
    delete openUrl[tabId];
    delete lastActiveAt[tabId];
    await chrome.storage.local.set({ tabOpenOrder: order, tabRecentOrder: recent, tabOpenUrl: openUrl, tabLastActiveAt: lastActiveAt });
    if (removeInfo.windowId !== undefined) {
      await cleanupSmallGroups(removeInfo.windowId);
      await refreshWindowBadge(removeInfo.windowId);
    }
  });
});

chrome.tabs.onDetached?.addListener((_tabId, detachInfo) => {
  if (detachInfo.oldWindowId !== undefined) {
    scheduleWindowCleanup(detachInfo.oldWindowId);
  }
});

chrome.tabs.onAttached?.addListener((tabId, attachInfo) => {
  if (attachInfo.newWindowId !== undefined) {
    scheduleAttachedTabGrouping(attachInfo.newWindowId, tabId);
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url || (changeInfo.status === "complete" && tab.url)) {
    enqueueMetadata(async () => {
      const saved = await chrome.storage.local.get("tabOpenUrl");
      const openUrl = saved.tabOpenUrl ?? {};
      if (tab.url) openUrl[tabId] = tab.url;
      await chrome.storage.local.set({ tabOpenUrl: openUrl });
    });
  }
  const restoringTab = startupRestoreInProgress || startupRestoredTabIds.has(tabId);
  if (restoringTab && changeInfo.status === "complete") releaseStartupTab(tabId);
  if (!restoringTab && changeInfo.groupId !== undefined && tab.windowId !== undefined) {
    scheduleWindowCleanup(tab.windowId);
  }
  if (!restoringTab && !tab.pinned && (changeInfo.title || changeInfo.url) && tab.groupId >= 0) {
    handleTabMetadataChangeSort(tab, changeInfo);
  }
  if (changeInfo.url || changeInfo.status === "complete") {
    const isNewTab = pendingNewTabIds.has(tabId);
    enqueueMetadata(() => processNewTab(tabId));
    // Trigger live navigation regroup on both full loads and SPA pushState URL
    // changes, while avoiding duplicate work for tabs still in new-tab intake.
    if (!restoringTab && !tab.pinned && !isNewTab && (changeInfo.status === "complete" || changeInfo.url)) {
      scheduleNavigationRegroup(tabId);
    }
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (tab?.id === undefined || tab.windowId === undefined) return;
  const menuId = String(info.menuItemId ?? "");

  if (menuId === OPEN_SIDEPANEL_MENU_ID) {
    if (chrome.sidePanel?.open) {
      await chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
    }
    return;
  }

  if (menuId === MENU_ID) {
    const settings = await loadSettings();
    const resolved = resolveGroupTarget(tab, settings);
    if (resolved) {
      const groupId = await groupTabsForTarget(tab.windowId, resolved, settings, { ignoreMinThreshold: true });
      await flashBadge(groupId !== null ? "✓" : "0", groupId !== null ? "#1e8e3e" : "#5f6368");
    } else {
      await flashBadge("—", "#5f6368");
    }
    return;
  }

  if (menuId.startsWith(COLOR_ITEM_PREFIX)) {
    const color = menuId.slice(COLOR_ITEM_PREFIX.length);
    const settings = await loadSettings();
    const resolved = resolveGroupTarget(tab, settings);
    const key = resolved?.key ?? domainFor(tab, { includePortForLocalhost: settings.includePortForLocalhost });
    if (key && GROUP_COLORS.includes(color)) {
      await applyQuickDomainRule({ action: "color", domain: key, color });
      await flashBadge("🎨", "#1769e0");
    }
    return;
  }

  if (menuId === RULE_EXCLUDE_ID || menuId === RULE_COMBINE_ID) {
    const settings = await loadSettings();
    const host = domainFor(tab, { includePortForLocalhost: settings.includePortForLocalhost });
    if (!host) {
      await flashBadge("—", "#5f6368");
      return;
    }
    const targetDomain = menuId === RULE_COMBINE_ID ? baseDomainFor(host) : host;
    const action = menuId === RULE_EXCLUDE_ID ? "exclude" : "combine";
    await applyQuickDomainRule({ action, domain: targetDomain, windowId: tab.windowId });
    await flashBadge(action === "exclude" ? "✕" : "⊕", "#1e8e3e");
    return;
  }

  if (menuId === GROUP_ACTION_SLEEP_ID && tab.groupId >= 0) {
    const result = await sleepGroupTabs(tab.groupId);
    await flashBadge(String(result.slept), "#1769e0");
    return;
  }

  if (menuId === GROUP_ACTION_UNGROUP_ID && tab.groupId >= 0) {
    const tabs = await chrome.tabs.query({ groupId: tab.groupId });
    const ids = tabs.filter((t) => !t.pinned && t.id !== undefined).map((t) => t.id);
    if (ids.length) {
      await saveUndoSnapshot(tab.windowId, "ungroup");
      await withTabEditRetry(() => chrome.tabs.ungroup(ids));
    }
    await flashBadge(String(ids.length), "#5f6368");
    return;
  }

  if (menuId === GROUP_ACTION_SAVE_WS_ID && tab.groupId >= 0) {
    try {
      const result = await saveGroupAsWorkspace(tab.groupId);
      await flashBadge(`+${result.count}`, "#1e8e3e");
    } catch {
      await flashBadge("!", "#c62828");
    }
    return;
  }

  if (menuId === GROUP_ACTION_DEDUP_ID && tab.groupId >= 0) {
    const result = await deduplicateGroup(tab.groupId, tab.windowId);
    await flashBadge(String(result.closed), result.closed ? "#1e8e3e" : "#5f6368");
    return;
  }

  const sortMode = menuId.startsWith(SORT_GROUP_ITEM_PREFIX)
    ? menuId.slice(SORT_GROUP_ITEM_PREFIX.length)
    : null;
  if (!SORT_MODES.includes(sortMode) || tab.groupId < 0) return;

  const group = await chrome.tabGroups.get(tab.groupId).catch(() => null);
  if (!group) return;
  const saved = await chrome.storage.local.get(["groupSortModes", "groupSortModesByTitle"]);
  const groupSortModes = saved.groupSortModes ?? {};
  const groupSortModesByTitle = saved.groupSortModesByTitle ?? {};
  const baseTitle = stripTabCountSuffix(group.title ?? "");
  groupSortModes[group.id] = { mode: sortMode, title: baseTitle, color: group.color };
  if (baseTitle) groupSortModesByTitle[baseTitle] = sortMode;
  await chrome.storage.local.set({ groupSortModes, groupSortModesByTitle });

  const settings = await loadSettings();
  await sortGroup(group.id, settings, group);
  await flashBadge("↕", "#1769e0");
});

chrome.tabGroups.onUpdated.addListener((group) => {
  const wasCollapsed = groupCollapsedState.get(group.id) ?? false;
  groupCollapsedState.set(group.id, Boolean(group.collapsed));
  enqueueMetadata(async () => {
    const saved = await chrome.storage.local.get(["groupSortModes", "groupSortModesByTitle", "autoSleepOnCollapse", "autoSleepExcludeDomains"]);
    const groupSortModes = saved.groupSortModes ?? {};
    const groupSortModesByTitle = saved.groupSortModesByTitle ?? {};
    const preference = groupSortModes[group.id];
    if (preference && typeof preference === "object") {
      const nextTitle = stripTabCountSuffix(group.title ?? "");
      if (nextTitle && nextTitle !== stripTabCountSuffix(preference.title)) {
        groupSortModesByTitle[nextTitle] = preference.mode;
      }
      groupSortModes[group.id] = { ...preference, title: nextTitle, color: group.color };
      await chrome.storage.local.set({ groupSortModes, groupSortModesByTitle });
    }
    if (group.collapsed && !wasCollapsed && saved.autoSleepOnCollapse) {
      const excludeDomains = saved.autoSleepExcludeDomains !== undefined
        ? normalizeExcludeDomainsList(saved.autoSleepExcludeDomains)
        : DEFAULT_AUTO_SLEEP_EXCLUDE_DOMAINS;
      await sleepGroupTabs(group.id, { excludeDomains }).catch(() => {});
    }
  });
});

chrome.alarms?.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_AUTO_SLEEP) {
    await runAutoSleepSweep().catch((error) => console.warn("Auto-sleep sweep failed", error));
  } else if (alarm.name === ALARM_AUTO_SNAPSHOT) {
    await captureRollingSnapshot().catch((error) => console.warn("Auto-snapshot failed", error));
  } else if (alarm.name === ALARM_RESUME_PAUSE) {
    await chrome.storage.local.set({ autoGroupPausedUntil: 0 });
    await flashBadge("▶", "#1e8e3e");
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === "open-side-panel") {
    if (!chrome.sidePanel?.open) return;
    if (tab?.windowId !== undefined) {
      await chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
      return;
    }
    const fallbackWin = await chrome.windows.getLastFocused().catch(() => null);
    if (fallbackWin?.id !== undefined) {
      await chrome.sidePanel.open({ windowId: fallbackWin.id }).catch(() => {});
    }
    return;
  }
  const winId = tab?.windowId
    ?? (await chrome.windows.getLastFocused().catch(() => null))?.id
    ?? (await chrome.windows.getCurrent().catch(() => null))?.id;
  if (winId === undefined) return;
  if (command === "group-window") {
    const count = await groupWindow(winId);
    await flashBadge(String(count), "#1e8e3e");
  } else if (command === "toggle-collapse-window") {
    const result = await toggleCollapseWindow(winId);
    await flashBadge(result.collapsed ? "–" : "+", "#1769e0");
  } else if (command === "ungroup-window") {
    const result = await ungroupWindow(winId);
    await flashBadge(result.ungrouped ? String(result.ungrouped) : "0", "#5f6368");
  }
});

function escapeOmniboxXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const OMNIBOX_COMMANDS = [
  { key: "group", desc: "Group tabs in the current window by domain" },
  { key: "ungroup", desc: "Ungroup all tabs in the current window" },
  { key: "collapse", desc: "Collapse all tab groups in the current window" },
  { key: "expand", desc: "Expand all tab groups in the current window" },
  { key: "sleep", desc: "Sleep inactive tabs outside the active group" },
  { key: "undo", desc: "Undo last group/ungroup action in this window" },
  { key: "consolidate", desc: "Pull matching domain tabs from other windows" },
  { key: "group-all", desc: "Group tabs across all open browser windows" }
];

chrome.omnibox?.onInputChanged.addListener(async (rawText, suggest) => {
  try {
    const query = String(rawText ?? "").trim().toLowerCase();
    chrome.omnibox.setDefaultSuggestion({
      description: query
        ? `Domain Tab Grouper: jump to tab/group or run <match>${escapeOmniboxXml(query)}</match>`
        : "Domain Tab Grouper: type a tab title, domain, group, workspace, or command (group, sleep, undo…)"
    });

    const suggestions = [];
    for (const cmd of OMNIBOX_COMMANDS) {
      if (!query || cmd.key.includes(query) || cmd.desc.toLowerCase().includes(query)) {
        suggestions.push({
          content: `cmd:${cmd.key}`,
          description: `<match>${escapeOmniboxXml(cmd.key)}</match> — <dim>${escapeOmniboxXml(cmd.desc)}</dim>`
        });
      }
    }

    const [tabs, groups, saved] = await Promise.all([
      chrome.tabs.query({}),
      chrome.tabGroups.query({}),
      chrome.storage.local.get("savedWorkspaces")
    ]);
    const workspaces = Array.isArray(saved.savedWorkspaces) ? saved.savedWorkspaces : [];
    const wsQuery = query.startsWith("ws ") ? query.slice(3).trim() : query;
    for (const ws of workspaces) {
      if (!query || query.startsWith("ws") || ws.name.toLowerCase().includes(wsQuery)) {
        if (wsQuery && !ws.name.toLowerCase().includes(wsQuery)) continue;
        suggestions.push({
          content: `ws:${ws.id}`,
          description: `Workspace: <match>${escapeOmniboxXml(ws.name)}</match> <dim>(${ws.tabs?.length ?? 0} tabs)</dim>`
        });
      }
    }

    for (const group of groups) {
      const title = stripTabCountSuffix(group.title || "Untitled group");
      if (!query || title.toLowerCase().includes(query)) {
        suggestions.push({
          content: `group:${group.windowId}:${group.id}`,
          description: `Group: <match>${escapeOmniboxXml(title)}</match> <dim>(${escapeOmniboxXml(group.color)})</dim>`
        });
      }
    }

    if (query) {
      for (const tab of tabs) {
        if (tab.id === undefined) continue;
        const title = tab.title || tab.url || "";
        const url = tab.url || "";
        if (title.toLowerCase().includes(query) || url.toLowerCase().includes(query)) {
          suggestions.push({
            content: `tab:${tab.windowId}:${tab.id}`,
            description: `${escapeOmniboxXml(title.slice(0, 80))} — <url>${escapeOmniboxXml(url.slice(0, 90))}</url>`
          });
        }
        if (suggestions.length >= 10) break;
      }
    }

    suggest(suggestions.slice(0, 8));
  } catch (error) {
    console.warn("Omnibox suggestion error", error);
  }
});

chrome.omnibox?.onInputEntered.addListener(async (rawText) => {
  try {
    const input = String(rawText ?? "").trim();
    const win = await chrome.windows.getLastFocused().catch(() => null);
    const windowId = win?.id;

    if (input.startsWith("tab:")) {
      const [, winStr, tabStr] = input.split(":");
      const targetWin = Number(winStr);
      const targetTab = Number(tabStr);
      if (Number.isFinite(targetWin)) await chrome.windows.update(targetWin, { focused: true }).catch(() => {});
      if (Number.isFinite(targetTab)) await chrome.tabs.update(targetTab, { active: true }).catch(() => {});
      return;
    }

    if (input.startsWith("group:")) {
      const [, winStr, groupStr] = input.split(":");
      const targetWin = Number(winStr);
      const targetGroup = Number(groupStr);
      if (Number.isFinite(targetWin)) await chrome.windows.update(targetWin, { focused: true }).catch(() => {});
      if (Number.isFinite(targetGroup)) {
        await chrome.tabGroups.update(targetGroup, { collapsed: false }).catch(() => {});
        const groupTabs = await chrome.tabs.query({ groupId: targetGroup });
        if (groupTabs[0]?.id !== undefined) await chrome.tabs.update(groupTabs[0].id, { active: true }).catch(() => {});
      }
      return;
    }

    if (input.startsWith("ws:")) {
      const wsId = input.slice(3);
      const { savedWorkspaces = [] } = await chrome.storage.local.get("savedWorkspaces");
      const ws = savedWorkspaces.find((item) => item.id === wsId);
      if (ws) await restoreWorkspace(ws);
      return;
    }

    const cmd = input.startsWith("cmd:") ? input.slice(4) : input.toLowerCase();
    if (windowId !== undefined) {
      if (cmd === "group") {
        const count = await groupWindow(windowId);
        await flashBadge(String(count), "#1e8e3e");
        return;
      }
      if (cmd === "ungroup") {
        const res = await ungroupWindow(windowId);
        await flashBadge(String(res.ungrouped), "#5f6368");
        return;
      }
      if (cmd === "collapse" || cmd === "expand") {
        const groups = await chrome.tabGroups.query({ windowId });
        const collapsed = cmd === "collapse";
        await Promise.all(groups.map((g) => withTabEditRetry(() => chrome.tabGroups.update(g.id, { collapsed }))));
        await flashBadge(collapsed ? "–" : "+", "#1769e0");
        return;
      }
      if (cmd === "sleep") {
        const res = await sleepInactiveTabs(windowId);
        await flashBadge(String(res.slept), "#1769e0");
        return;
      }
      if (cmd === "undo") {
        await undoLastWindowAction(windowId);
        await flashBadge("↩", "#1e8e3e");
        return;
      }
      if (cmd === "consolidate") {
        const res = await consolidateDomainsIntoWindow(windowId);
        await flashBadge(String(res.moved), "#1e8e3e");
        return;
      }
      if (cmd === "group-all") {
        const res = await applyRulesToAllWindows();
        await flashBadge(String(res.groups), "#1e8e3e");
        return;
      }
    }

    // Fallback: jump to first matching tab or workspace name
    const lower = input.toLowerCase();
    const tabs = await chrome.tabs.query({});
    const match = tabs.find((t) => (t.title ?? "").toLowerCase().includes(lower) || (t.url ?? "").toLowerCase().includes(lower));
    if (match?.id !== undefined) {
      if (match.windowId !== undefined) await chrome.windows.update(match.windowId, { focused: true }).catch(() => {});
      await chrome.tabs.update(match.id, { active: true }).catch(() => {});
    }
  } catch (error) {
    console.warn("Omnibox execution failed", error);
  }
});

chrome.windows.onFocusChanged?.addListener((windowId) => {
  if (windowId !== undefined && windowId >= 0) refreshWindowBadge(windowId);
});

chrome.tabGroups.onCreated?.addListener((group) => {
  refreshWindowBadge(group.windowId);
});

chrome.storage.onChanged?.addListener((changes, areaName) => {
  if (syncWriteInFlight) return;
  if (areaName === "local") {
    const touchedSyncKey = Object.keys(changes).some((key) => SYNC_SETTING_KEYS.includes(key));
    if (touchedSyncKey) {
      pushSettingsToSync().catch((error) => console.warn("Could not push settings to Chrome sync", error));
    }
  } else if (areaName === "sync" && changes[SYNC_STORAGE_KEY]?.newValue) {
    chrome.storage.local.get("syncSettingsEnabled").then(({ syncSettingsEnabled }) => {
      if (syncSettingsEnabled) {
        pullSettingsFromSync().catch((error) => console.warn("Could not pull settings from Chrome sync", error));
      }
    }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "group-window") {
    groupWindow(message.windowId).then((groups) => sendResponse({ groups })).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "ungroup-window") {
    ungroupWindow(message.windowId).then((result) => sendResponse(result)).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "get-undo-state") {
    getUndoStack(message.windowId)
      .then((stack) => {
        const latest = stack.length ? stack[stack.length - 1] : null;
        sendResponse({ available: Boolean(latest), count: stack.length, action: latest?.action ?? null });
      })
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "undo-window-action") {
    undoLastWindowAction(message.windowId).then((result) => sendResponse(result)).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "sleep-inactive-tabs") {
    sleepInactiveTabs(message.windowId).then((result) => sendResponse(result)).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "apply-rules-all-windows") {
    applyRulesToAllWindows().then((result) => sendResponse(result)).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "sort-all-groups") {
    sortAllGroups().then(() => sendResponse({ ok: true })).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "refresh-existing-groups") {
    refreshExistingGroups().then(() => sendResponse({ ok: true })).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "arrange-all-windows") {
    (async () => {
      const settings = await loadSettings();
      const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
      for (const win of windows) {
        if (win.id !== undefined) await arrangeGroupsInWindow(win.id, settings);
      }
      sendResponse({ ok: true });
    })().catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "restore-workspace") {
    restoreWorkspace(message.workspace, {
      targetWindowId: message.targetWindowId ?? null,
      sleepInactive: message.sleepInactive ?? null
    })
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "sleep-group") {
    sleepGroupTabs(message.groupId).then((result) => sendResponse(result)).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "refresh-alarms") {
    ensureAlarms().then(() => sendResponse({ ok: true })).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "run-auto-sleep-now") {
    runAutoSleepSweep().then((result) => sendResponse(result)).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "capture-auto-snapshot") {
    captureRollingSnapshot({ force: true }).then((result) => sendResponse(result)).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "restore-auto-snapshot") {
    restoreAutoSnapshot(message.snapshotId).then((result) => sendResponse(result)).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "delete-auto-snapshot") {
    (async () => {
      const stored = await chrome.storage.local.get("autoSnapshots");
      const next = (stored.autoSnapshots ?? []).filter((item) => item.id !== message.snapshotId);
      await chrome.storage.local.set({ autoSnapshots: next });
      sendResponse({ ok: true });
    })().catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "sync-push-now") {
    pushSettingsToSync().then((result) => sendResponse(result)).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "sync-pull-now") {
    pullSettingsFromSync().then((result) => sendResponse(result)).catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "reset-settings") {
    (async () => {
      const defaults = buildDefaultSettings();
      await chrome.storage.local.set(defaults);
      await ensureAlarms();
      await refreshExistingGroups().catch(() => {});
      await refreshWindowBadge().catch(() => {});
      sendResponse({ ok: true });
    })().catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "get-pause-state") {
    loadSettings()
      .then((settings) => sendResponse({ paused: isAutoGroupingPaused(settings), pausedUntil: settings.autoGroupPausedUntil }))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "set-pause-state") {
    setAutoGroupPause(Number(message.durationMinutes) || 0)
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "refresh-badge") {
    refreshWindowBadge(message.windowId ?? null)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "quick-domain-rule") {
    applyQuickDomainRule(message)
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "group-single-domain") {
    (async () => {
      const settings = await loadSettings();
      const resolved = resolveGroupTarget(message.tab, settings);
      if (!resolved) {
        sendResponse({ grouped: false });
        return;
      }
      const groupId = await groupTabsForTarget(message.windowId, resolved, settings, { ignoreMinThreshold: true });
      await refreshWindowBadge(message.windowId);
      sendResponse({ grouped: groupId !== null, title: resolved.baseTitle });
    })().catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "consolidate-domains") {
    consolidateDomainsIntoWindow(message.windowId)
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "merge-all-windows") {
    mergeAllWindowsInto(message.windowId)
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "save-group-workspace") {
    saveGroupAsWorkspace(message.groupId, message.name ?? null)
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
  if (message?.type === "deduplicate-group") {
    deduplicateGroup(message.groupId, message.windowId)
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
});

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    loadSettings,
    isManagedGroup,
    groupMatchesTarget,
    sortModeForGroup,
    resolveManagedGroupIdentity,
    groupTabsForTarget,
    groupWindow,
    ungroupWindow,
    updateManagedGroupTitles,
    cleanupSmallGroups,
    handleSameTabNavigationRegroup,
    handleAttachedTabs,
    applyAutoCollapse,
    saveUndoSnapshot,
    getUndoStack,
    undoLastWindowAction,
    sleepInactiveTabs,
    sleepGroupTabs,
    runAutoSleepSweep,
    captureRollingSnapshot,
    restoreAutoSnapshot,
    restoreWorkspace,
    consolidateDomainsIntoWindow,
    mergeAllWindowsInto,
    saveGroupAsWorkspace,
    deduplicateGroup,
    setAutoGroupPause,
    isAutoGroupingPaused,
    applyQuickDomainRule,
    escapeOmniboxXml
  };
}
