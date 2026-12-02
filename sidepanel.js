const statsEl = document.querySelector("#sp-stats");
const searchInput = document.querySelector("#sp-search");
const treeEl = document.querySelector("#sp-tree");
const statusEl = document.querySelector("#sp-status");
const undoBtn = document.querySelector("#sp-undo");

let currentFilter = "all";
let renderTimer = null;

function setStatus(message) {
  statusEl.textContent = message;
}

async function currentWindowId() {
  const win = await chrome.windows.getCurrent();
  return win.id;
}

function scheduleRender() {
  if (renderTimer) clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    renderTimer = null;
    requestAnimationFrame(() => renderDashboard().catch((err) => console.warn("Side panel render failed", err)));
  }, 80);
}

async function refreshUndoButton(windowId) {
  try {
    const state = await chrome.runtime.sendMessage({ type: "get-undo-state", windowId });
    if (state?.available) {
      undoBtn.hidden = false;
      undoBtn.textContent = state.count > 1 ? `Undo (${state.count})` : "Undo";
    } else {
      undoBtn.hidden = true;
    }
  } catch {
    undoBtn.hidden = true;
  }
}

function createTabRow(tab, isDuplicate) {
  const li = document.createElement("li");
  li.className = `tab-row${tab.active ? " active-tab" : ""}${tab.discarded ? " sleeping-tab" : ""}`;

  const mainBtn = document.createElement("button");
  mainBtn.type = "button";
  mainBtn.className = "tab-main";
  const titleSpan = document.createElement("span");
  titleSpan.className = "tab-title";
  const flags = [];
  if (tab.pinned) flags.push("📌");
  if (tab.audible) flags.push("🔊");
  if (tab.discarded) flags.push("💤");
  if (isDuplicate) flags.push("×2");
  titleSpan.textContent = `${flags.length ? `${flags.join("")} ` : ""}${tab.title || tab.url || "Untitled"}`;

  const metaSpan = document.createElement("span");
  metaSpan.className = "tab-meta";
  metaSpan.textContent = domainFor(tab) || tab.url || "";
  mainBtn.append(titleSpan, metaSpan);
  mainBtn.title = tab.url || "";
  mainBtn.addEventListener("click", async () => {
    if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    if (tab.id !== undefined) await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  });

  const actions = document.createElement("div");
  actions.className = "tab-row-actions";

  if (!tab.active && !tab.pinned) {
    const sleepBtn = document.createElement("button");
    sleepBtn.type = "button";
    sleepBtn.textContent = tab.discarded ? "↻" : "💤";
    sleepBtn.title = tab.discarded ? "Reload tab" : "Sleep tab to free memory";
    sleepBtn.addEventListener("click", async () => {
      if (tab.discarded) await chrome.tabs.reload(tab.id).catch(() => {});
      else await chrome.tabs.discard(tab.id).catch(() => {});
      scheduleRender();
    });
    actions.append(sleepBtn);
  }

  const pinBtn = document.createElement("button");
  pinBtn.type = "button";
  pinBtn.textContent = tab.pinned ? "Unpin" : "Pin";
  pinBtn.title = tab.pinned ? "Unpin tab" : "Pin tab";
  pinBtn.addEventListener("click", async () => {
    await chrome.tabs.update(tab.id, { pinned: !tab.pinned }).catch(() => {});
    scheduleRender();
  });

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.textContent = "✕";
  closeBtn.title = "Close tab";
  closeBtn.setAttribute("aria-label", `Close ${tab.title || "tab"}`);
  closeBtn.addEventListener("click", async () => {
    await chrome.tabs.remove(tab.id).catch(() => {});
    scheduleRender();
  });

  actions.append(pinBtn, closeBtn);
  li.append(mainBtn, actions);
  return li;
}

function createGroupCard(group, tabs, duplicateIds, forceExpand = false) {
  const card = document.createElement("div");
  const color = GROUP_COLORS.includes(group.color) ? group.color : "grey";
  card.className = `group-card color-${color}`;

  const header = document.createElement("div");
  header.className = "group-header";

  const titleBtn = document.createElement("button");
  titleBtn.type = "button";
  titleBtn.className = "group-title-btn";
  const collapsed = Boolean(group.collapsed) && !forceExpand;
  titleBtn.textContent = `${collapsed ? "▸" : "▾"} ${stripTabCountSuffix(group.title) || "Untitled group"}`;
  titleBtn.title = "Toggle group collapse";
  titleBtn.addEventListener("click", async () => {
    await chrome.tabGroups.update(group.id, { collapsed: !group.collapsed }).catch(() => {});
    scheduleRender();
  });

  const sleeping = tabs.filter((t) => t.discarded).length;
  const count = document.createElement("span");
  count.className = "group-count";
  count.textContent = `${tabs.length}${sleeping ? ` · ${sleeping}💤` : ""}`;

  const actions = document.createElement("div");
  actions.className = "group-actions";

  const sleepBtn = document.createElement("button");
  sleepBtn.type = "button";
  sleepBtn.textContent = "💤";
  sleepBtn.title = "Sleep tabs in this group";
  sleepBtn.addEventListener("click", async () => {
    try {
      const res = await chrome.runtime.sendMessage({ type: "sleep-group", groupId: group.id });
      if (res?.error) throw new Error(res.error);
      setStatus(res?.slept ? `Slept ${res.slept} tab${res.slept === 1 ? "" : "s"} in group.` : "No eligible tabs to sleep.");
      scheduleRender();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not sleep group tabs.");
    }
  });

  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.textContent = "Save";
  saveBtn.title = "Save this group as a workspace";
  saveBtn.addEventListener("click", async () => {
    try {
      const res = await chrome.runtime.sendMessage({ type: "save-group-workspace", groupId: group.id });
      if (res?.error) throw new Error(res.error);
      setStatus(res?.name ? `Saved “${res.name}” (${res.count ?? 0} tabs).` : "Saved group as workspace.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not save group as workspace.");
    }
  });

  const ungroupBtn = document.createElement("button");
  ungroupBtn.type = "button";
  ungroupBtn.textContent = "Ungroup";
  ungroupBtn.title = "Ungroup tabs in this group";
  ungroupBtn.addEventListener("click", async () => {
    try {
      const ids = tabs.filter((t) => !t.pinned && t.id !== undefined).map((t) => t.id);
      if (ids.length) await chrome.tabs.ungroup(ids).catch(() => {});
      setStatus(`Ungrouped ${ids.length} tab${ids.length === 1 ? "" : "s"}.`);
      scheduleRender();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not ungroup tabs.");
    }
  });

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.textContent = "✕";
  closeBtn.title = "Close all tabs in this group";
  closeBtn.addEventListener("click", async () => {
    try {
      if (tabs.length > 1 && !window.confirm(`Close all ${tabs.length} tabs in “${group.title || "Untitled group"}”?`)) return;
      const ids = tabs.filter((t) => t.id !== undefined).map((t) => t.id);
      if (ids.length) await chrome.tabs.remove(ids).catch(() => {});
      scheduleRender();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not close group tabs.");
    }
  });

  actions.append(sleepBtn, saveBtn, ungroupBtn, closeBtn);
  header.append(titleBtn, count, actions);
  card.append(header);

  if (!collapsed) {
    const list = document.createElement("ul");
    list.className = "tab-list";
    for (const tab of tabs) {
      list.append(createTabRow(tab, duplicateIds.has(tab.id)));
    }
    card.append(list);
  }
  return card;
}

async function renderDashboard() {
  const curWinId = await currentWindowId();
  await refreshUndoButton(curWinId);
  const [windows, allTabs, allGroups] = await Promise.all([
    chrome.windows.getAll({ windowTypes: ["normal"] }),
    chrome.tabs.query({}),
    chrome.tabGroups.query({})
  ]);

  // Identify duplicates across all open tabs
  const byUrl = new Map();
  for (const tab of allTabs) {
    if (!tab.url || tab.id === undefined) continue;
    const key = duplicateKeyForUrl(tab.url, "ignore-tracking");
    const list = byUrl.get(key) ?? [];
    list.push(tab.id);
    byUrl.set(key, list);
  }
  const duplicateIds = new Set();
  for (const ids of byUrl.values()) {
    if (ids.length > 1) ids.forEach((id) => duplicateIds.add(id));
  }

  const totalSleeping = allTabs.filter((t) => t.discarded).length;
  statsEl.textContent = `${allTabs.length} tabs · ${allGroups.length} groups · ${totalSleeping} sleeping${duplicateIds.size ? ` · ${duplicateIds.size} dupes` : ""}`;

  const query = searchInput.value.trim().toLowerCase();
  const groupById = new Map(allGroups.map((g) => [g.id, g]));

  const matchesTab = (tab) => {
    if (currentFilter === "current" && tab.windowId !== curWinId) return false;
    if (currentFilter === "audible" && !tab.audible) return false;
    if (currentFilter === "sleeping" && !tab.discarded) return false;
    if (currentFilter === "duplicates" && !duplicateIds.has(tab.id)) return false;
    if (currentFilter === "ungrouped" && (tab.groupId >= 0 || tab.pinned)) return false;
    if (!query) return true;
    const groupTitle = tab.groupId >= 0 ? (groupById.get(tab.groupId)?.title ?? "") : "";
    return (tab.title ?? "").toLowerCase().includes(query)
      || (tab.url ?? "").toLowerCase().includes(query)
      || groupTitle.toLowerCase().includes(query);
  };

  treeEl.replaceChildren();
  const orderedWindows = [...windows].sort((a, b) => (a.id === curWinId ? -1 : b.id === curWinId ? 1 : a.id - b.id));
  let renderedTabs = 0;

  for (let wIdx = 0; wIdx < orderedWindows.length; wIdx += 1) {
    const win = orderedWindows[wIdx];
    if (currentFilter === "current" && win.id !== curWinId) continue;
    const winTabs = allTabs
      .filter((t) => t.windowId === win.id && matchesTab(t))
      .sort((a, b) => a.index - b.index);
    if (!winTabs.length) continue;

    const block = document.createElement("section");
    block.className = "window-block";
    if (orderedWindows.length > 1) {
      const heading = document.createElement("div");
      heading.className = "window-heading";
      heading.textContent = win.id === curWinId
        ? `Current window (${winTabs.length})`
        : `Window ${wIdx + 1} (${winTabs.length})`;
      block.append(heading);
    }

    const pinnedTabs = winTabs.filter((t) => t.pinned);
    const ungroupedTabs = winTabs.filter((t) => !t.pinned && t.groupId < 0);
    const groupedMap = new Map();
    for (const tab of winTabs) {
      if (tab.pinned || tab.groupId < 0) continue;
      const list = groupedMap.get(tab.groupId) ?? [];
      list.push(tab);
      groupedMap.set(tab.groupId, list);
    }

    if (pinnedTabs.length) {
      const card = document.createElement("div");
      card.className = "group-card color-grey";
      const header = document.createElement("div");
      header.className = "group-header";
      const label = document.createElement("span");
      label.className = "group-title-btn";
      label.textContent = `📌 Pinned (${pinnedTabs.length})`;
      header.append(label);
      const list = document.createElement("ul");
      list.className = "tab-list";
      pinnedTabs.forEach((tab) => list.append(createTabRow(tab, duplicateIds.has(tab.id))));
      card.append(header, list);
      block.append(card);
    }

    const forceExpand = Boolean(query) || currentFilter !== "all";
    for (const [groupId, gTabs] of groupedMap.entries()) {
      const group = groupById.get(groupId);
      if (!group) continue;
      block.append(createGroupCard(group, gTabs, duplicateIds, forceExpand));
    }

    if (ungroupedTabs.length) {
      const card = document.createElement("div");
      card.className = "group-card color-grey";
      const header = document.createElement("div");
      header.className = "group-header";
      const label = document.createElement("span");
      label.className = "group-title-btn";
      label.textContent = `Ungrouped (${ungroupedTabs.length})`;
      header.append(label);
      const list = document.createElement("ul");
      list.className = "tab-list";
      ungroupedTabs.forEach((tab) => list.append(createTabRow(tab, duplicateIds.has(tab.id))));
      card.append(header, list);
      block.append(card);
    }

    renderedTabs += winTabs.length;
    treeEl.append(block);
  }

  if (!renderedTabs) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "No matching tabs found.";
    treeEl.append(empty);
  }
}

for (const chip of document.querySelectorAll(".chip")) {
  chip.addEventListener("click", () => {
    currentFilter = chip.dataset.filter;
    for (const c of document.querySelectorAll(".chip")) c.classList.toggle("active", c === chip);
    renderDashboard().catch((err) => console.warn("Side panel render failed", err));
  });
}

searchInput.addEventListener("input", () => scheduleRender());
document.addEventListener("keydown", (event) => {
  if (event.key === "/" && document.activeElement !== searchInput) {
    event.preventDefault();
    searchInput.focus();
  }
});

document.querySelector("#sp-options").addEventListener("click", () => chrome.runtime.openOptionsPage());

document.querySelector("#sp-group").addEventListener("click", async () => {
  try {
    const winId = await currentWindowId();
    const res = await chrome.runtime.sendMessage({ type: "group-window", windowId: winId });
    if (res?.error) throw new Error(res.error);
    const groups = res?.groups ?? 0;
    setStatus(`Grouped into ${groups} group${groups === 1 ? "" : "s"}.`);
    scheduleRender();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not group tabs.");
  }
});

document.querySelector("#sp-collapse").addEventListener("click", async () => {
  try {
    const winId = await currentWindowId();
    const groups = await chrome.tabGroups.query({ windowId: winId });
    await Promise.all(groups.map((g) => chrome.tabGroups.update(g.id, { collapsed: true }).catch(() => {})));
    setStatus(`Collapsed ${groups.length} group${groups.length === 1 ? "" : "s"}.`);
    scheduleRender();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not collapse groups.");
  }
});

document.querySelector("#sp-expand").addEventListener("click", async () => {
  try {
    const winId = await currentWindowId();
    const groups = await chrome.tabGroups.query({ windowId: winId });
    await Promise.all(groups.map((g) => chrome.tabGroups.update(g.id, { collapsed: false }).catch(() => {})));
    setStatus(`Expanded ${groups.length} group${groups.length === 1 ? "" : "s"}.`);
    scheduleRender();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not expand groups.");
  }
});

document.querySelector("#sp-sleep").addEventListener("click", async () => {
  try {
    const winId = await currentWindowId();
    const res = await chrome.runtime.sendMessage({ type: "sleep-inactive-tabs", windowId: winId });
    if (res?.error) throw new Error(res.error);
    setStatus(res?.slept ? `Slept ${res.slept} inactive tab${res.slept === 1 ? "" : "s"}.` : "No eligible inactive tabs to sleep.");
    scheduleRender();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not sleep inactive tabs.");
  }
});

document.querySelector("#sp-consolidate").addEventListener("click", async () => {
  try {
    const winId = await currentWindowId();
    const res = await chrome.runtime.sendMessage({ type: "consolidate-domains", windowId: winId });
    if (res?.error) throw new Error(res.error);
    setStatus(res?.moved ? `Pulled ${res.moved} matching tab${res.moved === 1 ? "" : "s"} from other windows.` : "No matching tabs in other windows.");
    scheduleRender();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not consolidate domains.");
  }
});

document.querySelector("#sp-merge-windows").addEventListener("click", async () => {
  try {
    const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
    if (windows.length < 2) {
      setStatus("Only one browser window is open.");
      return;
    }
    if (!window.confirm(`Merge tabs from all ${windows.length} windows into the current window and group them?`)) return;
    const winId = await currentWindowId();
    const res = await chrome.runtime.sendMessage({ type: "merge-all-windows", windowId: winId });
    if (res?.error) throw new Error(res.error);
    const moved = res?.moved ?? 0;
    setStatus(`Merged ${moved} tab${moved === 1 ? "" : "s"} into this window.`);
    scheduleRender();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not merge windows.");
  }
});

undoBtn.addEventListener("click", async () => {
  try {
    const winId = await currentWindowId();
    const res = await chrome.runtime.sendMessage({ type: "undo-window-action", windowId: winId });
    if (res?.error) throw new Error(res.error);
    setStatus("Restored previous tab groups.");
    scheduleRender();
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not undo last action.");
  }
});

chrome.tabs.onCreated.addListener(scheduleRender);
chrome.tabs.onRemoved.addListener(scheduleRender);
chrome.tabs.onUpdated.addListener(scheduleRender);
chrome.tabs.onActivated.addListener(scheduleRender);
chrome.tabs.onMoved.addListener(scheduleRender);
chrome.tabs.onAttached.addListener(scheduleRender);
chrome.tabs.onDetached.addListener(scheduleRender);
chrome.tabGroups.onCreated?.addListener(scheduleRender);
chrome.tabGroups.onRemoved?.addListener(scheduleRender);
chrome.tabGroups.onUpdated?.addListener(scheduleRender);

renderDashboard().catch((err) => console.warn("Side panel render failed", err));
