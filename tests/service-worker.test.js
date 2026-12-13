const test = require("node:test");
const assert = require("node:assert/strict");

function createChromeMock() {
  const localStore = {};
  const sessionStore = {};
  const syncStore = {};
  const alarms = new Map();
  let nextTabId = 100;
  let nextGroupId = 10;
  let nextWindowId = 1;

  const state = {
    windows: new Map(),
    tabs: new Map(),
    groups: new Map(),
    badgeText: "",
    failUrls: new Set()
  };

  function makeStorageArea(store) {
    return {
      async get(keys) {
        if (keys === null || keys === undefined) return structuredClone(store);
        if (typeof keys === "string") return { [keys]: structuredClone(store[keys]) };
        if (Array.isArray(keys)) {
          const out = {};
          for (const k of keys) if (k in store) out[k] = structuredClone(store[k]);
          return out;
        }
        const out = {};
        for (const [k, def] of Object.entries(keys)) out[k] = k in store ? structuredClone(store[k]) : def;
        return out;
      },
      async set(items) {
        for (const [k, v] of Object.entries(items)) store[k] = structuredClone(v);
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) delete store[k];
      }
    };
  }

  function makeEvent() {
    const listeners = [];
    return {
      addListener(fn) { listeners.push(fn); },
      _listeners: listeners
    };
  }

  function reindexWindow(windowId) {
    const winTabs = [...state.tabs.values()]
      .filter((t) => t.windowId === windowId)
      .sort((a, b) => (a.pinned === b.pinned ? a.index - b.index : a.pinned ? -1 : 1));
    winTabs.forEach((tab, idx) => { tab.index = idx; });
  }

  const chromeMock = {
    _state: state,
    _localStore: localStore,
    _sessionStore: sessionStore,
    _reset() {
      for (const k of Object.keys(localStore)) delete localStore[k];
      for (const k of Object.keys(sessionStore)) delete sessionStore[k];
      for (const k of Object.keys(syncStore)) delete syncStore[k];
      alarms.clear();
      state.windows.clear();
      state.tabs.clear();
      state.groups.clear();
      state.failUrls.clear();
      state.badgeText = "";
      nextTabId = 100;
      nextGroupId = 10;
      nextWindowId = 1;
    },
    _addWindow(opts = {}) {
      const id = opts.id ?? nextWindowId++;
      const win = { id, type: opts.type ?? "normal", incognito: Boolean(opts.incognito), focused: Boolean(opts.focused) };
      state.windows.set(id, win);
      return win;
    },
    _addGroup(opts = {}) {
      const id = opts.id ?? nextGroupId++;
      const group = {
        id,
        windowId: opts.windowId ?? 1,
        title: opts.title ?? "",
        color: opts.color ?? "grey",
        collapsed: Boolean(opts.collapsed)
      };
      state.groups.set(id, group);
      return group;
    },
    _addTab(opts = {}) {
      const id = opts.id ?? nextTabId++;
      const windowId = opts.windowId ?? 1;
      if (!state.windows.has(windowId)) chromeMock._addWindow({ id: windowId });
      const winCount = [...state.tabs.values()].filter((t) => t.windowId === windowId).length;
      const tab = {
        id,
        windowId,
        index: opts.index ?? winCount,
        url: opts.url ?? "https://example.com/",
        title: opts.title ?? "Example",
        pinned: Boolean(opts.pinned),
        active: Boolean(opts.active),
        audible: Boolean(opts.audible),
        discarded: Boolean(opts.discarded),
        autoDiscardable: opts.autoDiscardable !== false,
        status: opts.status ?? "complete",
        groupId: opts.groupId ?? -1,
        lastAccessed: opts.lastAccessed ?? Date.now()
      };
      state.tabs.set(id, tab);
      reindexWindow(windowId);
      return tab;
    },
    runtime: {
      lastError: null,
      onInstalled: makeEvent(),
      onStartup: makeEvent(),
      onMessage: makeEvent()
    },
    storage: {
      local: makeStorageArea(localStore),
      session: makeStorageArea(sessionStore),
      sync: makeStorageArea(syncStore),
      onChanged: makeEvent()
    },
    alarms: {
      async create(name, info) { alarms.set(name, info); },
      async clear(name) { alarms.delete(name); },
      onAlarm: makeEvent()
    },
    action: {
      async setBadgeText({ text }) { state.badgeText = text; },
      async setBadgeBackgroundColor() {}
    },
    contextMenus: {
      removeAll(cb) { cb?.(); },
      create(_props, cb) { cb?.(); },
      onClicked: makeEvent()
    },
    commands: { onCommand: makeEvent() },
    omnibox: {
      setDefaultSuggestion() {},
      onInputChanged: makeEvent(),
      onInputEntered: makeEvent()
    },
    sidePanel: {
      async open() {}
    },
    windows: {
      async getAll({ windowTypes } = {}) {
        return [...state.windows.values()].filter((w) => !windowTypes || windowTypes.includes(w.type));
      },
      async getCurrent() { return [...state.windows.values()][0] ?? { id: 1, type: "normal" }; },
      async getLastFocused() { return [...state.windows.values()][0] ?? { id: 1, type: "normal" }; },
      async get(id) { return state.windows.get(id); },
      async create(opts = {}) {
        const win = chromeMock._addWindow({ focused: opts.focused });
        const tab = chromeMock._addTab({ windowId: win.id, url: opts.url ?? "about:blank", active: true });
        return { ...win, tabs: [tab] };
      },
      async update(id, props) {
        const win = state.windows.get(id);
        if (win) Object.assign(win, props);
        return win;
      },
      async remove(id) {
        state.windows.delete(id);
        for (const [tid, tab] of state.tabs.entries()) if (tab.windowId === id) state.tabs.delete(tid);
      },
      onRemoved: makeEvent(),
      onFocusChanged: makeEvent()
    },
    tabs: {
      async query(filter = {}) {
        return [...state.tabs.values()]
          .filter((tab) => {
            if (filter.windowId !== undefined && tab.windowId !== filter.windowId) return false;
            if (filter.groupId !== undefined && tab.groupId !== filter.groupId) return false;
            if (filter.active !== undefined && tab.active !== filter.active) return false;
            return true;
          })
          .map((t) => ({ ...t }));
      },
      async get(id) {
        const tab = state.tabs.get(id);
        if (!tab) throw new Error(`No tab with id: ${id}`);
        return { ...tab };
      },
      async create(opts = {}) {
        if (state.failUrls.has(opts.url)) throw new Error("Blocked URL");
        return { ...chromeMock._addTab(opts) };
      },
      async update(id, props) {
        const tab = state.tabs.get(id);
        if (!tab) throw new Error(`No tab with id: ${id}`);
        if (props.active) {
          for (const other of state.tabs.values()) {
            if (other.windowId === tab.windowId) other.active = false;
          }
        }
        Object.assign(tab, props);
        reindexWindow(tab.windowId);
        return { ...tab };
      },
      async move(id, { windowId, index }) {
        const tab = state.tabs.get(id);
        if (!tab) throw new Error(`No tab with id: ${id}`);
        const oldWin = tab.windowId;
        if (windowId !== undefined && windowId !== oldWin) {
          tab.windowId = windowId;
          tab.groupId = -1;
        }
        const siblings = [...state.tabs.values()]
          .filter((t) => t.windowId === tab.windowId && t.id !== tab.id)
          .sort((a, b) => a.index - b.index);
        const targetPos = index < 0 || index >= siblings.length ? siblings.length : index;
        siblings.splice(targetPos, 0, tab);
        siblings.forEach((t, i) => { t.index = i; });
        if (oldWin !== tab.windowId) reindexWindow(oldWin);
        return { ...tab };
      },
      async remove(ids) {
        const list = Array.isArray(ids) ? ids : [ids];
        for (const id of list) {
          const tab = state.tabs.get(id);
          if (!tab) continue;
          const winId = tab.windowId;
          state.tabs.delete(id);
          reindexWindow(winId);
        }
      },
      async group({ tabIds, groupId, createProperties }) {
        const ids = Array.isArray(tabIds) ? tabIds : [tabIds];
        let gid = groupId;
        if (gid === undefined) {
          const firstTab = state.tabs.get(ids[0]);
          const winId = createProperties?.windowId ?? firstTab?.windowId ?? 1;
          gid = chromeMock._addGroup({ windowId: winId }).id;
        }
        for (const id of ids) {
          const tab = state.tabs.get(id);
          if (tab) tab.groupId = gid;
        }
        for (const existingGid of [...state.groups.keys()]) {
          const hasTabs = [...state.tabs.values()].some((t) => t.groupId === existingGid);
          if (!hasTabs) state.groups.delete(existingGid);
        }
        return gid;
      },
      async ungroup(ids) {
        const list = Array.isArray(ids) ? ids : [ids];
        for (const id of list) {
          const tab = state.tabs.get(id);
          if (tab) tab.groupId = -1;
        }
        // Remove empty groups
        for (const gid of [...state.groups.keys()]) {
          const hasTabs = [...state.tabs.values()].some((t) => t.groupId === gid);
          if (!hasTabs) state.groups.delete(gid);
        }
      },
      async discard(id) {
        const tab = state.tabs.get(id);
        if (!tab || tab.active || tab.pinned) return undefined;
        tab.discarded = true;
        return { ...tab };
      },
      onCreated: makeEvent(),
      onActivated: makeEvent(),
      onRemoved: makeEvent(),
      onDetached: makeEvent(),
      onAttached: makeEvent(),
      onReplaced: makeEvent(),
      onUpdated: makeEvent()
    },
    tabGroups: {
      async query(filter = {}) {
        return [...state.groups.values()]
          .filter((g) => filter.windowId === undefined || g.windowId === filter.windowId)
          .map((g) => ({ ...g }));
      },
      async get(id) {
        const g = state.groups.get(id);
        if (!g) throw new Error(`No group with id: ${id}`);
        return { ...g };
      },
      async update(id, props) {
        const g = state.groups.get(id);
        if (!g) throw new Error(`No group with id: ${id}`);
        Object.assign(g, props);
        return { ...g };
      },
      async move(id) {
        return state.groups.get(id);
      },
      onCreated: makeEvent(),
      onUpdated: makeEvent(),
      onRemoved: makeEvent()
    }
  };

  return chromeMock;
}

const chromeMock = createChromeMock();
global.chrome = chromeMock;
const sw = require("../service-worker.js");

test("groupWindow protects manually created groups and preserves manual group colors", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  const manualGroup = chromeMock._addGroup({ id: 50, windowId: 1, title: "Tax Prep", color: "green" });
  const manualTab = chromeMock._addTab({ windowId: 1, url: "https://github.com/my-taxes", groupId: manualGroup.id });
  const freeTab1 = chromeMock._addTab({ windowId: 1, url: "https://github.com/org/repo1" });
  const freeTab2 = chromeMock._addTab({ windowId: 1, url: "https://github.com/org/repo2" });

  await sw.groupWindow(1);

  assert.equal(chromeMock._state.tabs.get(manualTab.id).groupId, manualGroup.id);
  const g1 = chromeMock._state.tabs.get(freeTab1.id).groupId;
  const g2 = chromeMock._state.tabs.get(freeTab2.id).groupId;
  assert.ok(g1 >= 0 && g1 === g2 && g1 !== manualGroup.id);

  // User manually colors the github.com group purple with autoColorGroups off
  chromeMock._state.groups.get(g1).color = "purple";
  await sw.groupWindow(1);
  assert.equal(chromeMock._state.groups.get(g1).color, "purple");
});

test("updateManagedGroupTitles does not rename a managed group based on a foreign tab dragged to index 0", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  await chromeMock.storage.local.set({ managedDomains: ["github.com"], showTabCount: true });
  const ghGroup = chromeMock._addGroup({ id: 20, windowId: 1, title: "github.com", color: "blue" });
  chromeMock._addTab({ windowId: 1, url: "https://stackoverflow.com/q/1", groupId: ghGroup.id, index: 0 });
  chromeMock._addTab({ windowId: 1, url: "https://github.com/a/b", groupId: ghGroup.id, index: 1 });

  await sw.updateManagedGroupTitles(1);
  assert.equal(chromeMock._state.groups.get(ghGroup.id).title, "github.com (2)");
  assert.equal(chromeMock._state.groups.get(ghGroup.id).color, "blue");
});

test("handleSameTabNavigationRegroup moves SPA path navigations and respects pause state", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  await chromeMock.storage.local.set({
    regroupOnNavigation: true,
    customGroups: [{ name: "Acme", color: "green", patterns: ["github.com/acme/*"] }],
    managedDomains: ["github.com", "Acme"]
  });
  const ghGroup = chromeMock._addGroup({ id: 25, windowId: 1, title: "github.com", color: "grey" });
  const tab = chromeMock._addTab({ windowId: 1, url: "https://github.com/acme/web", groupId: ghGroup.id, status: "complete" });

  // While paused, navigation regroup should do nothing
  await sw.setAutoGroupPause(-1);
  await sw.handleSameTabNavigationRegroup(tab.id);
  assert.equal(chromeMock._state.tabs.get(tab.id).groupId, ghGroup.id);

  // After resuming, it moves into the Acme custom group
  await sw.setAutoGroupPause(0);
  await sw.handleSameTabNavigationRegroup(tab.id);
  const newGroupId = chromeMock._state.tabs.get(tab.id).groupId;
  assert.notEqual(newGroupId, ghGroup.id);
  assert.equal(chromeMock._state.groups.get(newGroupId).title, "Acme");
  assert.equal(chromeMock._state.groups.get(newGroupId).color, "green");
});

test("multi-step Undo stack restores multiple sequential actions cleanly", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  const t1 = chromeMock._addTab({ windowId: 1, url: "https://alpha.com/1" });
  const t2 = chromeMock._addTab({ windowId: 1, url: "https://alpha.com/2" });

  await sw.groupWindow(1);
  assert.ok(chromeMock._state.tabs.get(t1.id).groupId >= 0);

  await sw.ungroupWindow(1);
  assert.equal(chromeMock._state.tabs.get(t1.id).groupId, -1);

  const stack = await sw.getUndoStack(1);
  assert.equal(stack.length, 2);

  // Undo ungroup -> tabs are grouped again
  await sw.undoLastWindowAction(1);
  assert.ok(chromeMock._state.tabs.get(t1.id).groupId >= 0);
  assert.equal(chromeMock._state.tabs.get(t1.id).groupId, chromeMock._state.tabs.get(t2.id).groupId);

  // Undo group -> tabs are ungrouped again
  await sw.undoLastWindowAction(1);
  assert.equal(chromeMock._state.tabs.get(t1.id).groupId, -1);
  assert.equal((await sw.getUndoStack(1)).length, 0);
});

test("runAutoSleepSweep sleeps idle tabs while protecting active, active group, pinned, audible, and excluded domains", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  const now = 1_000_000_000;
  const old = now - 45 * 60 * 1000;
  const fresh = now - 5 * 60 * 1000;

  await chromeMock.storage.local.set({
    autoSleepMinutes: 30,
    autoSleepProtectActiveGroup: true,
    autoSleepExcludeDomains: ["mail.google.com"]
  });

  const activeGroup = chromeMock._addGroup({ id: 30, windowId: 1, title: "Active" });
  const otherGroup = chromeMock._addGroup({ id: 31, windowId: 1, title: "Idle" });

  const tActive = chromeMock._addTab({ windowId: 1, url: "https://a.com", active: true, groupId: activeGroup.id });
  const tActiveSibling = chromeMock._addTab({ windowId: 1, url: "https://a.com/2", groupId: activeGroup.id });
  const tPinned = chromeMock._addTab({ windowId: 1, url: "https://b.com", pinned: true });
  const tAudible = chromeMock._addTab({ windowId: 1, url: "https://c.com", audible: true, groupId: otherGroup.id });
  const tExcluded = chromeMock._addTab({ windowId: 1, url: "https://mail.google.com/inbox", groupId: otherGroup.id });
  const tFresh = chromeMock._addTab({ windowId: 1, url: "https://d.com", groupId: otherGroup.id });
  const tIdle = chromeMock._addTab({ windowId: 1, url: "https://e.com", groupId: otherGroup.id });

  await chromeMock.storage.local.set({
    tabLastActiveAt: {
      [tActive.id]: old,
      [tActiveSibling.id]: old,
      [tPinned.id]: old,
      [tAudible.id]: old,
      [tExcluded.id]: old,
      [tFresh.id]: fresh,
      [tIdle.id]: old
    }
  });

  const res = await sw.runAutoSleepSweep(now);
  assert.equal(res.slept, 1);
  assert.equal(chromeMock._state.tabs.get(tIdle.id).discarded, true);
  assert.equal(chromeMock._state.tabs.get(tActiveSibling.id).discarded, false);
  assert.equal(chromeMock._state.tabs.get(tPinned.id).discarded, false);
  assert.equal(chromeMock._state.tabs.get(tAudible.id).discarded, false);
  assert.equal(chromeMock._state.tabs.get(tExcluded.id).discarded, false);
  assert.equal(chromeMock._state.tabs.get(tFresh.id).discarded, false);
});

test("applyAutoCollapse respects audible groups and Focus-pinned custom groups", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  await chromeMock.storage.local.set({
    autoCollapseInactive: true,
    keepAudibleGroupsExpanded: true,
    customGroups: [{ name: "Comms", color: "blue", patterns: ["slack.com"], keepExpandedInFocusMode: true }]
  });
  const gActive = chromeMock._addGroup({ id: 40, windowId: 1, title: "Docs", collapsed: true });
  const gComms = chromeMock._addGroup({ id: 41, windowId: 1, title: "Comms", collapsed: false });
  const gMusic = chromeMock._addGroup({ id: 42, windowId: 1, title: "Music", collapsed: false });
  const gOther = chromeMock._addGroup({ id: 43, windowId: 1, title: "Other", collapsed: false });

  chromeMock._addTab({ windowId: 1, url: "https://docs.test", groupId: gActive.id, active: true });
  chromeMock._addTab({ windowId: 1, url: "https://slack.com", groupId: gComms.id });
  chromeMock._addTab({ windowId: 1, url: "https://music.test", groupId: gMusic.id, audible: true });
  chromeMock._addTab({ windowId: 1, url: "https://other.test", groupId: gOther.id });

  await sw.applyAutoCollapse(1, gActive.id);
  assert.equal(chromeMock._state.groups.get(gActive.id).collapsed, false);
  assert.equal(chromeMock._state.groups.get(gComms.id).collapsed, false);
  assert.equal(chromeMock._state.groups.get(gMusic.id).collapsed, false);
  assert.equal(chromeMock._state.groups.get(gOther.id).collapsed, true);
});

test("restoreWorkspace supports lazy sleeping restore and skips failing tab URLs", async () => {
  chromeMock._reset();
  chromeMock._state.failUrls.add("https://broken.invalid/tab");
  const ws = {
    name: "Project",
    groups: [{ key: "g1", title: "Dev", color: "purple", collapsed: false, firstIndex: 0 }],
    tabs: [
      { url: "https://github.com/a", active: true, pinned: false, groupKey: "g1" },
      { url: "https://broken.invalid/tab", active: false, pinned: false, groupKey: "g1" },
      { url: "https://github.com/b", active: false, pinned: false, groupKey: "g1" }
    ]
  };
  const result = await sw.restoreWorkspace(ws, { sleepInactive: true });
  assert.equal(result.skipped, 1);
  assert.equal(result.slept, 1);

  const tabs = [...chromeMock._state.tabs.values()];
  assert.equal(tabs.length, 2);
  const sleepingTab = tabs.find((t) => t.url === "https://github.com/b");
  const activeTab = tabs.find((t) => t.url === "https://github.com/a");
  assert.equal(activeTab.active, true);
  assert.equal(activeTab.discarded, false);
  assert.equal(sleepingTab.discarded, true);
});

test("captureRollingSnapshot deduplicates unchanged state and restoreAutoSnapshot restores windows", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  chromeMock._addTab({ windowId: 1, url: "https://example.com/one", active: true });

  const first = await sw.captureRollingSnapshot();
  assert.equal(first.saved, true);
  const second = await sw.captureRollingSnapshot();
  assert.equal(second.saved, false);
  assert.equal(second.unchanged, true);

  const restored = await sw.restoreAutoSnapshot(first.snapshot.id);
  assert.equal(restored.windows, 1);
  assert.equal(restored.tabs, 1);
});

test("consolidateDomainsIntoWindow pulls matching tabs from other windows and deduplicateGroup closes extras", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  chromeMock._addWindow({ id: 2 });
  chromeMock._addTab({ windowId: 1, url: "https://github.com/org/one", active: true });
  const remoteMatch = chromeMock._addTab({ windowId: 2, url: "https://github.com/org/one?utm_source=test" });
  const remoteOther = chromeMock._addTab({ windowId: 2, url: "https://unrelated.org/" });

  const pulled = await sw.consolidateDomainsIntoWindow(1);
  assert.equal(pulled.moved, 1);
  assert.equal(chromeMock._state.tabs.get(remoteMatch.id).windowId, 1);
  assert.equal(chromeMock._state.tabs.get(remoteOther.id).windowId, 2);

  const groupId = chromeMock._state.tabs.get(remoteMatch.id).groupId;
  const dedup = await sw.deduplicateGroup(groupId, 1);
  assert.equal(dedup.closed, 1);
});

test("commands.onCommand open-side-panel invokes chrome.sidePanel.open synchronously with tab.windowId", async () => {
  chromeMock._reset();
  const listener = chromeMock.commands.onCommand._listeners[0];
  assert.equal(typeof listener, "function");

  const originalOpen = chromeMock.sidePanel.open;
  const calls = [];
  chromeMock.sidePanel.open = (opts) => {
    calls.push(opts);
    return Promise.resolve();
  };

  try {
    const promise = listener("open-side-panel", { id: 101, windowId: 42 });
    // Must have been called synchronously before any await so Chrome preserves the user gesture.
    assert.deepEqual(calls, [{ windowId: 42 }]);
    await promise;
  } finally {
    chromeMock.sidePanel.open = originalOpen;
  }
});

test("handleAttachedTabs merges duplicate group brought from another window into pre-existing group", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  await chromeMock.storage.local.set({ managedDomains: ["github.com"], showTabCount: true });

  // Pre-existing group in Window 1 has a HIGHER id than the incoming group from Window 2.
  const existingGroup = chromeMock._addGroup({ id: 30, windowId: 1, title: "github.com (2)", color: "purple" });
  const existingTab1 = chromeMock._addTab({ windowId: 1, url: "https://github.com/org/one", groupId: existingGroup.id });
  const existingTab2 = chromeMock._addTab({ windowId: 1, url: "https://github.com/org/two", groupId: existingGroup.id });

  // Incoming tab moved from Window 2 arrives inside a duplicate group with a LOWER id.
  const incomingGroup = chromeMock._addGroup({ id: 12, windowId: 1, title: "github.com (1)", color: "blue" });
  const incomingTab = chromeMock._addTab({ windowId: 1, url: "https://github.com/org/three", groupId: incomingGroup.id });

  await sw.handleAttachedTabs(1, [incomingTab.id]);

  // All 3 tabs should be in Window 1's pre-existing group, preserving its ID and color.
  assert.equal(chromeMock._state.tabs.get(existingTab1.id).groupId, existingGroup.id);
  assert.equal(chromeMock._state.tabs.get(existingTab2.id).groupId, existingGroup.id);
  assert.equal(chromeMock._state.tabs.get(incomingTab.id).groupId, existingGroup.id);
  assert.equal(chromeMock._state.groups.size, 1);
  assert.equal(chromeMock._state.groups.get(existingGroup.id).color, "purple");
  assert.equal(chromeMock._state.groups.get(existingGroup.id).title, "github.com (3)");
});

test("handleAttachedTabs joins ungrouped attached tab to existing domain group in auto-group mode", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  await chromeMock.storage.local.set({ managedDomains: ["github.com"], newTabMode: "auto-group" });

  const existingGroup = chromeMock._addGroup({ id: 20, windowId: 1, title: "github.com", color: "cyan" });
  const existingTab = chromeMock._addTab({ windowId: 1, url: "https://github.com/org/one", groupId: existingGroup.id });
  const attachedTab = chromeMock._addTab({ windowId: 1, url: "https://github.com/org/two", groupId: -1 });

  await sw.handleAttachedTabs(1, [attachedTab.id]);

  assert.equal(chromeMock._state.tabs.get(existingTab.id).groupId, existingGroup.id);
  assert.equal(chromeMock._state.tabs.get(attachedTab.id).groupId, existingGroup.id);
  assert.equal(chromeMock._state.groups.size, 1);
});

test("handleAttachedTabs respects manual groups, pause state, and off mode for ungrouped tabs", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  await chromeMock.storage.local.set({ managedDomains: ["github.com"], newTabMode: "auto-group" });

  const ghGroup = chromeMock._addGroup({ id: 20, windowId: 1, title: "github.com", color: "blue" });
  chromeMock._addTab({ windowId: 1, url: "https://github.com/org/one", groupId: ghGroup.id });
  const manualGroup = chromeMock._addGroup({ id: 50, windowId: 1, title: "Research", color: "green" });
  const droppedInManual = chromeMock._addTab({ windowId: 1, url: "https://github.com/org/notes", groupId: manualGroup.id });

  await sw.handleAttachedTabs(1, [droppedInManual.id]);
  assert.equal(chromeMock._state.tabs.get(droppedInManual.id).groupId, manualGroup.id);

  // When auto-grouping is paused, an ungrouped attached tab is left ungrouped.
  await sw.setAutoGroupPause(-1);
  const pausedTab = chromeMock._addTab({ windowId: 1, url: "https://github.com/org/paused", groupId: -1 });
  await sw.handleAttachedTabs(1, [pausedTab.id]);
  assert.equal(chromeMock._state.tabs.get(pausedTab.id).groupId, -1);

  // When unpaused but newTabMode is "off", an ungrouped attached tab is not auto-grouped.
  await sw.setAutoGroupPause(0);
  await chromeMock.storage.local.set({ newTabMode: "off" });
  await sw.handleAttachedTabs(1, [pausedTab.id]);
  assert.equal(chromeMock._state.tabs.get(pausedTab.id).groupId, -1);
});

test("groupTabsForTarget serializes concurrent calls in the same window without creating duplicate groups", async () => {
  chromeMock._reset();
  chromeMock._addWindow({ id: 1 });
  const tab1 = chromeMock._addTab({ windowId: 1, url: "https://github.com/org/a" });
  const tab2 = chromeMock._addTab({ windowId: 1, url: "https://github.com/org/b" });

  const settings = await sw.loadSettings();
  const target = globalThis.resolveGroupTarget(tab1, settings);

  const [g1, g2] = await Promise.all([
    sw.groupTabsForTarget(1, target, settings, { waitForMetadata: false, automatic: true }),
    sw.groupTabsForTarget(1, target, settings, { waitForMetadata: false, automatic: true })
  ]);

  assert.equal(g1, g2);
  assert.equal(chromeMock._state.groups.size, 1);
  assert.equal(chromeMock._state.tabs.get(tab1.id).groupId, g1);
  assert.equal(chromeMock._state.tabs.get(tab2.id).groupId, g1);
});
