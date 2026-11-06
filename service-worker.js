importScripts("common.js");

const MENU_ID = "group-tabs-by-domain";
const SORT_GROUP_MENU_ID = "sort-tab-group";
const SORT_GROUP_ITEM_PREFIX = "sort-tab-group-";
let metadataQueue = Promise.resolve();
let newTabSettingsMigration = null;
const automaticGroupingInProgress = new Set();
const pendingNewTabIds = new Set();
const workspaceRestoreWindowIds = new Set();
const scheduledGroupSorts = new Map();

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

function enqueueMetadata(task) {
  metadataQueue = metadataQueue.then(task).catch((error) => console.warn("Tab metadata update failed", error));
  return metadataQueue;
}

async function migrateNewTabSettings() {
  const saved = await chrome.storage.local.get(["newTabSettingsSchemaVersion", "newTabPolicy", "newTabScope", "differentDomainAction"]);
  if (saved.newTabSettingsSchemaVersion >= 1) return;

  const policy = NEW_TAB_POLICIES.includes(saved.newTabPolicy) ? saved.newTabPolicy : "opener-domain";
  const action = DIFFERENT_DOMAIN_ACTIONS.includes(saved.differentDomainAction)
    ? saved.differentDomainAction
    : "nearby-domain-group";
  await chrome.storage.local.set({
    newTabSettingsSchemaVersion: 1,
    newTabPolicy: policy === "manual" ? "opener-domain" : policy,
    newTabScope: NEW_TAB_SCOPES.includes(saved.newTabScope) ? saved.newTabScope : "grouped-opener",
    differentDomainAction: action
  });
}

function ensureNewTabSettings() {
  newTabSettingsMigration ??= migrateNewTabSettings();
  return newTabSettingsMigration;
}

async function ensureMetadata() {
  const saved = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder", "tabOpenUrl", "nextTabOrder", "nextTabOpenOrder"]);
  let order = saved.tabOpenOrder;
  let recent = saved.tabRecentOrder;
  const openUrl = saved.tabOpenUrl ?? {};
  let changed = false;
  let currentTabs = null;

  if (!order) {
    currentTabs = await chrome.tabs.query({});
    order = {};
    let sequence = 0;
    for (const tab of currentTabs.sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index))) {
      if (tab.id === undefined) continue;
      order[tab.id] = ++sequence;
      if (tab.url) openUrl[tab.id] = tab.url;
    }
    changed = true;
  }

  recent ??= { ...order };
  if (!saved.tabOpenUrl) {
    currentTabs ??= await chrome.tabs.query({});
    for (const tab of currentTabs) {
      if (tab.id === undefined) continue;
      if (tab.url) openUrl[tab.id] = tab.url;
    }
    changed = true;
  }
  const highestSavedOrder = Math.max(0, ...Object.values(order).map((value) => Number(value) || 0));
  const nextTabOrder = Math.max(
    Number(saved.nextTabOrder) || 0,
    Number(saved.nextTabOpenOrder) || 0,
    highestSavedOrder
  );
  const initialized = { tabOpenOrder: order, tabRecentOrder: recent, nextTabOrder };
  if (!saved.tabRecentOrder || saved.nextTabOrder !== nextTabOrder) changed = true;
  if (changed || !saved.tabOpenUrl) {
    await chrome.storage.local.set({ ...initialized, tabOpenUrl: openUrl });
  }
  return initialized;
}

async function reconcileRestoredTabs() {
  const tabs = await chrome.tabs.query({});
  const saved = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder", "tabOpenUrl", "nextTabOrder", "nextTabOpenOrder"]);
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
  }

  await chrome.storage.local.set({
    tabOpenOrder: order,
    tabRecentOrder: recent,
    tabOpenUrl: openUrl,
    nextTabOrder: next
  });
}

async function loadSettings() {
  await ensureNewTabSettings();
  const saved = await chrome.storage.local.get(["sortMode", "groupSortModes", "groupSortModesByTitle", "domainRules", "domainColors", "managedDomains", "newTabPolicy", "newTabScope", "differentDomainAction", "newTabPlacement"]);
  return {
    sortMode: normalizeSortMode(saved.sortMode),
    groupSortModes: saved.groupSortModes ?? {},
    groupSortModesByTitle: saved.groupSortModesByTitle ?? {},
    domainRules: saved.domainRules ?? [],
    domainColors: saved.domainColors ?? {},
    managedDomains: saved.managedDomains ?? [],
    newTabPolicy: NEW_TAB_POLICIES.includes(saved.newTabPolicy) ? saved.newTabPolicy : "opener-domain",
    newTabScope: NEW_TAB_SCOPES.includes(saved.newTabScope) ? saved.newTabScope : "grouped-opener",
    differentDomainAction: DIFFERENT_DOMAIN_ACTIONS.includes(saved.differentDomainAction) ? saved.differentDomainAction : "nearby-domain-group",
    newTabPlacement: NEW_TAB_PLACEMENTS.includes(saved.newTabPlacement) ? saved.newTabPlacement : "below-opener"
  };
}

function sortModeForGroup(group, settings) {
  const savedForId = settings.groupSortModes[group.id];
  const idMode = typeof savedForId === "string"
    ? savedForId
    : savedForId?.title === (group.title ?? "") && savedForId?.color === group.color
      ? savedForId.mode
      : null;
  const titleMode = group.title ? settings.groupSortModesByTitle[group.title] : null;
  return normalizeSortMode(idMode ?? titleMode ?? settings.sortMode);
}

async function sortGroup(groupId, settings = null, group = null) {
  settings ??= await loadSettings();
  group ??= await chrome.tabGroups.get(groupId).catch(() => null);
  if (!group) return;
  const metadata = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder"]);
  await sortTabsWithinGroup(groupId, sortModeForGroup(group, settings), metadata.tabOpenOrder ?? {}, metadata.tabRecentOrder ?? {});
}

async function placeUngroupedTab(tab, settings = null) {
  settings ??= await loadSettings();
  if (settings.newTabPlacement === "chrome-default" || tab.id === undefined || tab.windowId === undefined) return;
  let targetIndex = 0;
  if (settings.newTabPlacement === "below-opener" && tab.openerTabId !== undefined) {
    const opener = await chrome.tabs.get(tab.openerTabId).catch(() => null);
    if (opener?.windowId === tab.windowId) {
      if (opener.groupId >= 0) {
        const groupTabs = await chrome.tabs.query({ groupId: opener.groupId });
        targetIndex = groupTabs.length ? Math.max(...groupTabs.map((item) => item.index)) + 1 : opener.index + 1;
      } else {
        targetIndex = opener.index + 1;
      }
    }
  }
  await chrome.tabs.move(tab.id, { windowId: tab.windowId, index: targetIndex });
}

async function addTabToGroup(tab, groupId, title = null, settings = null) {
  settings ??= await loadSettings();
  const resultingGroupId = await chrome.tabs.group({ tabIds: [tab.id], groupId });
  if (title) {
    const color = settings.domainColors[title];
    await chrome.tabGroups.update(resultingGroupId, {
      title,
      color: GROUP_COLORS.includes(color) ? color : "grey"
    });
    const managed = new Set(settings.managedDomains);
    managed.add(title);
    await chrome.storage.local.set({ managedDomains: [...managed] });
  }
  await sortGroup(resultingGroupId, settings);
}

async function findAdjacentDomainGroup(windowId, sourceGroupId, key, newTabId) {
  const windowTabs = await chrome.tabs.query({ windowId });
  const newTab = windowTabs.find((tab) => tab.id === newTabId);
  const stableIndex = (tab) => tab.index - (newTab && tab.index > newTab.index ? 1 : 0);
  const sourceTabs = windowTabs.filter((tab) => tab.groupId === sourceGroupId && tab.id !== newTabId);
  if (!sourceTabs.length) return null;
  const sourceStart = Math.min(...sourceTabs.map(stableIndex));
  const sourceEnd = Math.max(...sourceTabs.map(stableIndex));
  const groups = await chrome.tabGroups.query({ windowId });
  const candidates = groups
    .filter((group) => group.id !== sourceGroupId && group.title === key)
    .map((group) => ({ group, tabs: windowTabs.filter((tab) => tab.groupId === group.id && tab.id !== newTabId) }));
  const after = candidates.find(({ tabs }) => tabs.length && Math.min(...tabs.map(stableIndex)) === sourceEnd + 1);
  if (after) return after.group;
  const before = candidates.find(({ tabs }) => tabs.length && Math.max(...tabs.map(stableIndex)) === sourceStart - 1);
  return before?.group ?? null;
}

async function moveTabAfterGroup(tabId, groupId, windowId) {
  const groupTabs = await chrome.tabs.query({ groupId });
  if (!groupTabs.length) return;
  const index = Math.max(...groupTabs.map((tab) => tab.index)) + 1;
  await chrome.tabs.move(tabId, { windowId, index });
}

async function groupNewTabByDomain(tab, key, settings, { sourceGroupId = null, nearbyOnly = false, separateGroup = false } = {}) {
  let targetGroup = null;
  if (!separateGroup) {
    if (nearbyOnly && sourceGroupId !== null) {
      targetGroup = await findAdjacentDomainGroup(tab.windowId, sourceGroupId, key, tab.id);
    } else {
      const groups = await chrome.tabGroups.query({ windowId: tab.windowId });
      targetGroup = groups.find((group) => group.title === key) ?? null;
    }
  }
  if (targetGroup) {
    await addTabToGroup(tab, targetGroup.id, key, settings);
    return;
  }

  if (sourceGroupId !== null) await moveTabAfterGroup(tab.id, sourceGroupId, tab.windowId);
  const groupId = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId: tab.windowId } });
  await chrome.tabGroups.update(groupId, {
    title: key,
    color: GROUP_COLORS.includes(settings.domainColors[key]) ? settings.domainColors[key] : "grey"
  });
  const managed = new Set(settings.managedDomains);
  managed.add(key);
  await chrome.storage.local.set({ managedDomains: [...managed] });
  await sortGroup(groupId, settings);
}

async function processNewTab(tabId, createdFromTabId = undefined) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.id === undefined || tab.windowId === undefined || tab.groupId >= 0) return;
  if (automaticGroupingInProgress.has(tabId)) return;
  automaticGroupingInProgress.add(tabId);
  try {
    const settings = await loadSettings();
    const url = tab.url || tab.pendingUrl;
    if (tab.status !== "complete") return;

    const openerTabId = tab.openerTabId ?? createdFromTabId;
    const opener = openerTabId === undefined
      ? null
      : await chrome.tabs.get(openerTabId).catch(() => null);
    const sameWindowOpener = opener?.windowId === tab.windowId ? opener : null;
    const automaticEnabled = settings.newTabPolicy !== "manual";
    const openerInScope = sameWindowOpener
      && (settings.newTabScope === "any-opener" || sameWindowOpener.groupId >= 0);

    if (!automaticEnabled || !openerInScope) {
      await placeUngroupedTab(tab, settings);
      return;
    }

    const target = { ...tab, url };
    const host = domainFor(target);
    const key = host ? groupDomainFor(host, settings.domainRules) : null;
    if (!key) {
      await placeUngroupedTab(tab, settings);
      return;
    }

    if (settings.newTabPolicy === "domain" || sameWindowOpener.groupId < 0) {
      await groupNewTabByDomain(tab, key, settings);
      return;
    }

    const openerHost = domainFor(sameWindowOpener);
    const openerKey = openerHost ? groupDomainFor(openerHost, settings.domainRules) : null;
    if (openerKey && key === openerKey) {
      await addTabToGroup(tab, sameWindowOpener.groupId, null, settings);
      return;
    }

    if (settings.differentDomainAction === "nearby-domain-group") {
      await groupNewTabByDomain(tab, key, settings, { sourceGroupId: sameWindowOpener.groupId, nearbyOnly: true });
    } else if (settings.differentDomainAction === "domain-group") {
      await groupNewTabByDomain(tab, key, settings);
    } else if (settings.differentDomainAction === "separate-group") {
      await groupNewTabByDomain(tab, key, settings, { sourceGroupId: sameWindowOpener.groupId, separateGroup: true });
    } else if (settings.differentDomainAction === "ungrouped") {
      await placeUngroupedTab(tab, settings);
    }
  } catch (error) {
    console.warn("Could not apply new-tab grouping policy", error);
  } finally {
    automaticGroupingInProgress.delete(tabId);
  }
}

async function recordTabOpened(tabId, url = null) {
  await ensureMetadata();
  const saved = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder", "tabOpenUrl", "nextTabOrder"]);
  const order = saved.tabOpenOrder ?? {};
  const recent = saved.tabRecentOrder ?? {};
  const openUrl = saved.tabOpenUrl ?? {};
  let next = Number(saved.nextTabOrder) || 0;
  if (order[tabId] === undefined) {
    next += 1;
    order[tabId] = next;
    recent[tabId] = next;
  }
  if (url) openUrl[tabId] = url;
  await chrome.storage.local.set({ tabOpenOrder: order, tabRecentOrder: recent, tabOpenUrl: openUrl, nextTabOrder: next });
}

async function recordTabActivated(tabId) {
  await ensureMetadata();
  const saved = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder", "nextTabOrder"]);
  const order = saved.tabOpenOrder ?? {};
  const recent = saved.tabRecentOrder ?? {};
  const next = (saved.nextTabOrder ?? 0) + 1;
  recent[tabId] = next;
  await chrome.storage.local.set({ tabOpenOrder: order, tabRecentOrder: recent, nextTabOrder: next });
}

async function groupTabsForDomain(windowId, key, settings = null) {
  await metadataQueue;
  settings ??= await loadSettings();
  const tabs = await chrome.tabs.query({ windowId });
  const matchingTabs = tabs.filter((tab) => {
    const host = domainFor(tab);
    return host && groupDomainFor(host, settings.domainRules) === key && tab.id !== undefined;
  });
  if (matchingTabs.length === 0) return null;

  const groups = await chrome.tabGroups.query({ windowId });
  const existingGroup = groups
    .filter((group) => group.title === key)
    .sort((a, b) => a.id - b.id)[0];
  const groupId = existingGroup
    ? await chrome.tabs.group({ tabIds: matchingTabs.map((tab) => tab.id), groupId: existingGroup.id })
    : await chrome.tabs.group({ tabIds: matchingTabs.map((tab) => tab.id), createProperties: { windowId } });

  const color = settings.domainColors[key];
  await chrome.tabGroups.update(groupId, { title: key, color: GROUP_COLORS.includes(color) ? color : "grey" });

  await sortGroup(groupId, settings);

  const savedManaged = await chrome.storage.local.get("managedDomains");
  const managedDomains = new Set(savedManaged.managedDomains ?? settings.managedDomains);
  managedDomains.add(key);
  await chrome.storage.local.set({ managedDomains: [...managedDomains] });
  return groupId;
}

async function groupWindow(windowId) {
  const settings = await loadSettings();
  const tabs = await chrome.tabs.query({ windowId });
  const groupedDomains = new Set();
  const excludedTabIds = [];

  for (const tab of tabs) {
    const host = domainFor(tab);
    if (!host || tab.id === undefined) continue;
    const key = groupDomainFor(host, settings.domainRules);
    if (!key) excludedTabIds.push(tab.id);
    else groupedDomains.add(key);
  }

  if (excludedTabIds.length) {
    const managed = new Set(settings.managedDomains);
    const managedGroupIds = new Set((await chrome.tabGroups.query({ windowId }))
      .filter((group) => managed.has(group.title))
      .map((group) => group.id));
    const ungroupIds = tabs
      .filter((tab) => excludedTabIds.includes(tab.id) && tab.groupId >= 0 && managedGroupIds.has(tab.groupId))
      .map((tab) => tab.id);
    if (ungroupIds.length) await chrome.tabs.ungroup(ungroupIds);
  }
  for (const key of groupedDomains) await groupTabsForDomain(windowId, key, settings);
  return groupedDomains.size;
}

async function refreshExistingGroups() {
  const settings = await loadSettings();
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
  for (const window of windows) {
    if (window.id === undefined) continue;
    const groups = await chrome.tabGroups.query({ windowId: window.id });
    for (const group of groups) {
      if (!settings.managedDomains.includes(group.title)) continue;
      const color = settings.domainColors[group.title];
      await chrome.tabGroups.update(group.id, {
        color: GROUP_COLORS.includes(color) ? color : "grey"
      });
    }
  }
}

async function sortAllGroups() {
  const settings = await loadSettings();
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
  for (const window of windows) {
    if (window.id === undefined) continue;
    const groups = await chrome.tabGroups.query({ windowId: window.id });
    for (const group of groups.filter((item) => settings.managedDomains.includes(item.title))) {
      await sortGroup(group.id, settings, group);
    }
  }
}

async function restoreWorkspace(workspace) {
  const isWebUrl = (value) => {
    try {
      const url = new URL(value);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  };
  const tabsToRestore = (workspace.tabs ?? []).filter((tab) => isWebUrl(tab.url));
  if (!tabsToRestore.length) throw new Error("This workspace has no restorable web tabs.");

  let windowId;
  try {
    const createdWindow = await chrome.windows.create({
      url: "about:blank",
      focused: true
    });
    windowId = createdWindow.id;
    if (windowId === undefined) throw new Error("Chrome did not create a new window.");
    workspaceRestoreWindowIds.add(windowId);

    const placeholder = createdWindow.tabs?.[0] ?? (await chrome.tabs.query({ windowId }))[0];
    const createdTabs = [];
    for (let index = 0; index < tabsToRestore.length; index += 1) {
      createdTabs.push(await chrome.tabs.create({
        windowId,
        url: tabsToRestore[index].url,
        index: index + 1,
        active: false
      }));
    }
    if (createdTabs.length !== tabsToRestore.length) {
      throw new Error("Chrome did not restore all workspace tabs.");
    }
    if (placeholder?.id !== undefined) await chrome.tabs.remove(placeholder.id);

    const tabIdByKey = new Map();
    tabsToRestore.forEach((savedTab, index) => {
      if (savedTab.groupKey !== null && savedTab.groupKey !== undefined) {
        const ids = tabIdByKey.get(savedTab.groupKey) ?? [];
        ids.push(createdTabs[index].id);
        tabIdByKey.set(savedTab.groupKey, ids);
      }
    });

    for (let index = 0; index < tabsToRestore.length; index += 1) {
      if (tabsToRestore[index].pinned) {
        await chrome.tabs.update(createdTabs[index].id, { pinned: true });
      }
    }

    const groups = [...(workspace.groups ?? [])].sort((a, b) => a.firstIndex - b.firstIndex);
    const restoredCollapsedGroups = [];
    const restoredGroupPreferences = {};
    for (const group of groups) {
      const tabIds = tabIdByKey.get(group.key) ?? [];
      if (!tabIds.length) continue;
      const groupId = await chrome.tabs.group({ tabIds });
      await chrome.tabGroups.update(groupId, {
        title: group.title,
        color: GROUP_COLORS.includes(group.color) ? group.color : "grey"
      });
      restoredCollapsedGroups.push({ groupId, collapsed: Boolean(group.collapsed) });
      restoredGroupPreferences[groupId] = {
        mode: "manual",
        title: group.title ?? "",
        color: GROUP_COLORS.includes(group.color) ? group.color : "grey"
      };
    }

    if (Object.keys(restoredGroupPreferences).length) {
      const saved = await chrome.storage.local.get("groupSortModes");
      await chrome.storage.local.set({
        groupSortModes: { ...(saved.groupSortModes ?? {}), ...restoredGroupPreferences }
      });
    }

    const activeIndex = tabsToRestore.findIndex((tab) => tab.active);
    await chrome.tabs.update(createdTabs[activeIndex >= 0 ? activeIndex : 0].id, { active: true });
    for (const group of restoredCollapsedGroups) {
      await chrome.tabGroups.update(group.groupId, { collapsed: group.collapsed });
    }

    return { skipped: (workspace.tabs?.length ?? 0) - tabsToRestore.length };
  } catch (error) {
    if (windowId !== undefined) await chrome.windows.remove(windowId).catch(() => {});
    throw error;
  } finally {
    if (windowId !== undefined) workspaceRestoreWindowIds.delete(windowId);
  }
}

function createContextMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "Group all tabs with this domain",
      contexts: ["tab"]
    });
    chrome.contextMenus.create({
      id: SORT_GROUP_MENU_ID,
      title: "Sort this group",
      contexts: ["tab"]
    });
    for (const mode of SORT_MODES) {
      chrome.contextMenus.create({
        id: `${SORT_GROUP_ITEM_PREFIX}${mode}`,
        parentId: SORT_GROUP_MENU_ID,
        title: SORT_MODE_LABELS[mode],
        contexts: ["tab"]
      });
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  createContextMenus();
  ensureMetadata();
  ensureNewTabSettings();
});

chrome.runtime.onStartup.addListener(() => {
  enqueueMetadata(reconcileRestoredTabs);
});

chrome.tabs.onCreated.addListener((tab) => {
  if (tab.id === undefined) return;
  enqueueMetadata(async () => {
    await recordTabOpened(tab.id, tab.url ?? tab.pendingUrl ?? null);

    const currentTab = await chrome.tabs.get(tab.id).catch(() => null);
    if (!currentTab || currentTab.windowId === undefined) return;

    if (currentTab.groupId >= 0) {
      const settings = await loadSettings();
      scheduleGroupSort(currentTab.groupId, settings);
      return;
    }
    await processNewTab(currentTab.id, tab.openerTabId);
  });
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  enqueueMetadata(async () => {
    await recordTabActivated(tabId);
    const settings = await loadSettings();
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (tab?.groupId >= 0) {
      const group = await chrome.tabGroups.get(tab.groupId).catch(() => null);
      if (group && sortModeForGroup(group, settings).startsWith("recent-")) {
        scheduleGroupSort(tab.groupId, settings, group);
      }
    }
  });
});

chrome.tabs.onRemoved.addListener((tabId, removeInfo) => {
  if (removeInfo.isWindowClosing) return;
  enqueueMetadata(async () => {
    const saved = await chrome.storage.local.get(["tabOpenOrder", "tabRecentOrder", "tabOpenUrl"]);
    const order = saved.tabOpenOrder ?? {};
    const recent = saved.tabRecentOrder ?? {};
    const openUrl = saved.tabOpenUrl ?? {};
    delete order[tabId];
    delete recent[tabId];
    delete openUrl[tabId];
    await chrome.storage.local.set({ tabOpenOrder: order, tabRecentOrder: recent, tabOpenUrl: openUrl });
  });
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
  if ((changeInfo.title || changeInfo.url) && tab.groupId >= 0) {
    loadSettings().then(async (settings) => {
      const group = await chrome.tabGroups.get(tab.groupId).catch(() => null);
      if (!group) return;
      const mode = sortModeForGroup(group, settings);
      const shouldSort = (changeInfo.title && mode.startsWith("title-"))
        || (changeInfo.url && mode.startsWith("url-"));
      if (!shouldSort) return;
      scheduleGroupSort(tab.groupId, settings, group);
    });
  }
  if (changeInfo.url || changeInfo.status === "complete") {
    enqueueMetadata(() => processNewTab(tabId));
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (tab?.id === undefined || tab.windowId === undefined) return;
  if (info.menuItemId === MENU_ID) {
    const host = domainFor(tab);
    if (!host) return;
    const settings = await loadSettings();
    const key = groupDomainFor(host, settings.domainRules);
    if (key) await groupTabsForDomain(tab.windowId, key, settings);
    return;
  }

  const sortMode = typeof info.menuItemId === "string" && info.menuItemId.startsWith(SORT_GROUP_ITEM_PREFIX)
    ? info.menuItemId.slice(SORT_GROUP_ITEM_PREFIX.length)
    : null;
  if (!SORT_MODES.includes(sortMode) || tab.groupId < 0) return;

  const group = await chrome.tabGroups.get(tab.groupId).catch(() => null);
  if (!group) return;
  const saved = await chrome.storage.local.get(["groupSortModes", "groupSortModesByTitle"]);
  const groupSortModes = saved.groupSortModes ?? {};
  const groupSortModesByTitle = saved.groupSortModesByTitle ?? {};
  groupSortModes[group.id] = { mode: sortMode, title: group.title ?? "", color: group.color };
  if (group.title) groupSortModesByTitle[group.title] = sortMode;
  await chrome.storage.local.set({ groupSortModes, groupSortModesByTitle });

  const settings = await loadSettings();
  await sortGroup(group.id, settings, group);
});

chrome.tabGroups.onUpdated.addListener((group) => {
  enqueueMetadata(async () => {
    const saved = await chrome.storage.local.get("groupSortModes");
    const groupSortModes = saved.groupSortModes ?? {};
    const preference = groupSortModes[group.id];
    if (!preference || typeof preference !== "object") return;
    groupSortModes[group.id] = { ...preference, title: group.title ?? "", color: group.color };
    await chrome.storage.local.set({ groupSortModes });
  });
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "group-window") return;
  const window = await chrome.windows.getCurrent();
  if (window.id !== undefined) await groupWindow(window.id);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "group-window") {
    groupWindow(message.windowId).then((groups) => sendResponse({ groups })).catch((error) => sendResponse({ error: error.message }));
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
  if (message?.type === "restore-workspace") {
    restoreWorkspace(message.workspace)
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse({ error: error.message }));
    return true;
  }
});
