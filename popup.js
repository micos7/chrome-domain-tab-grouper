const status = document.querySelector("#status");
const windowStats = document.querySelector("#window-stats");
const sortSelect = document.querySelector("#sort-mode");
const pauseBar = document.querySelector(".pause-bar");
const pauseIndicator = document.querySelector("#pause-indicator");
const pauseSelect = document.querySelector("#pause-select");
const activeTabBar = document.querySelector("#active-tab-bar");
const activeTabSwatch = document.querySelector("#active-tab-swatch");
const activeTabDomain = document.querySelector("#active-tab-domain");
const quickExcludeBtn = document.querySelector("#quick-exclude-domain");
const quickCombineBtn = document.querySelector("#quick-combine-domain");
const quickColorSelect = document.querySelector("#quick-color-domain");
const dupCountPill = document.querySelector("#dup-count-pill");
const duplicateList = document.querySelector("#duplicate-list");
const duplicateScope = document.querySelector("#duplicate-scope");
const duplicateMatchMode = document.querySelector("#duplicate-match-mode");
const undoButton = document.querySelector("#undo-action");
const workspaceList = document.querySelector("#workspace-list");
const workspaceForm = document.querySelector("#workspace-form");
const workspaceName = document.querySelector("#workspace-name");
const snapshotCount = document.querySelector("#snapshot-count");
const popupSnapshotList = document.querySelector("#popup-snapshot-list");

let activeTabContext = null;
let cachedWindowId = null;

async function currentWindowId() {
  const current = await chrome.windows.getCurrent();
  if (current.id === undefined) throw new Error("Could not find the current window.");
  cachedWindowId = current.id;
  return current.id;
}

function switchTab(name) {
  for (const btn of document.querySelectorAll(".tab-btn")) {
    const isTarget = btn.id === `tab-btn-${name}`;
    btn.classList.toggle("active", isTarget);
    btn.setAttribute("aria-selected", String(isTarget));
  }
  for (const panel of document.querySelectorAll(".tab-panel")) {
    panel.hidden = panel.id !== `panel-${name}`;
  }
  if (name === "duplicates") {
    showDuplicateReview().catch((error) => { status.textContent = error.message; });
  } else if (name === "workspaces") {
    refreshWorkspaces().catch((error) => { status.textContent = error.message; });
  }
}

async function refreshStatsAndActiveTab() {
  try {
    const windowId = await currentWindowId();
    const [tabs, groups, settings] = await Promise.all([
      chrome.tabs.query({ windowId }),
      chrome.tabGroups.query({ windowId }),
      chrome.storage.local.get([
        "domainRules",
        "customGroups",
        "domainColors",
        "combineSubdomainsByDefault",
        "autoColorGroups",
        "titleStyle",
        "includePortForLocalhost"
      ])
    ]);
    const sleeping = tabs.filter((tab) => tab.discarded).length;
    windowStats.textContent = `${tabs.length} tab${tabs.length === 1 ? "" : "s"} · ${groups.length} group${groups.length === 1 ? "" : "s"}${sleeping ? ` · ${sleeping} sleeping` : ""}`;

    // Count duplicates in current window for live tab badge
    const seen = new Set();
    let dupTabs = 0;
    for (const tab of tabs) {
      if (!tab.url) continue;
      const key = duplicateKeyForUrl(tab.url, duplicateMatchMode.value);
      if (seen.has(key)) dupTabs += 1;
      else seen.add(key);
    }
    dupCountPill.textContent = String(dupTabs);
    dupCountPill.hidden = dupTabs === 0;

    const activeTab = tabs.find((tab) => tab.active);
    const host = activeTab ? domainFor(activeTab, { includePortForLocalhost: Boolean(settings.includePortForLocalhost) }) : null;
    if (!activeTab || !host) {
      activeTabContext = null;
      activeTabBar.hidden = true;
      return;
    }

    const trace = explainGroupTarget(activeTab, settings);
    const rules = settings.domainRules ?? [];
    const isExcluded = trace.matchedBy === "excluded";
    const base = baseDomainFor(host);
    const hasCombine = rules.some((r) => r.domain === base && r.action === "combine");
    const colorKey = trace.target?.key ?? host;
    const currentColor = trace.target?.color ?? "grey";

    activeTabContext = { tab: activeTab, windowId, host, base, colorKey, isExcluded, hasCombine };
    activeTabSwatch.className = `color-swatch swatch-${currentColor}`;
    activeTabDomain.textContent = isExcluded
      ? `${host} (excluded)`
      : trace.target && trace.target.baseTitle !== host
        ? `${host} → ${trace.target.baseTitle}`
        : host;
    quickExcludeBtn.textContent = isExcluded ? "Include" : "Exclude";
    quickCombineBtn.textContent = hasCombine ? "Split sub" : "Combine";
    quickCombineBtn.disabled = base === host && !hasCombine;
    quickColorSelect.value = settings.domainColors?.[colorKey] ?? "";
    activeTabBar.hidden = false;
  } catch (error) {
    console.warn("Could not refresh stats", error);
  }
}

async function refreshPauseState() {
  try {
    const state = await chrome.runtime.sendMessage({ type: "get-pause-state" });
    if (state?.paused) {
      pauseBar.classList.add("paused");
      if (state.pausedUntil === -1) {
        pauseIndicator.textContent = "Auto-grouping paused";
        pauseSelect.value = "-1";
      } else {
        const mins = Math.max(1, Math.ceil((state.pausedUntil - Date.now()) / 60000));
        pauseIndicator.textContent = `Paused (${mins}m left)`;
        pauseSelect.value = mins > 20 ? "60" : "15";
      }
    } else {
      pauseBar.classList.remove("paused");
      pauseIndicator.textContent = "Auto-grouping active";
      pauseSelect.value = "0";
    }
  } catch {
    // Keep defaults.
  }
}

async function captureCurrentWorkspace(name) {
  const windowId = await currentWindowId();
  const currentWindow = await chrome.windows.get(windowId);
  if (currentWindow.incognito || currentWindow.type !== "normal") {
    throw new Error("Workspaces can only be saved from a regular browser window.");
  }

  const [tabs, groups] = await Promise.all([
    chrome.tabs.query({ windowId }),
    chrome.tabGroups.query({ windowId })
  ]);
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const supportedTabs = tabs
    .filter((tab) => isHttpUrl(tab.url || tab.pendingUrl))
    .sort((a, b) => a.index - b.index);

  if (!supportedTabs.length) {
    throw new Error("This window has no HTTP or HTTPS tabs to save.");
  }

  const skipped = tabs.length - supportedTabs.length;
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
    id: crypto.randomUUID(),
    name,
    savedAt: Date.now(),
    tabs: savedTabs,
    groups: [...savedGroups.values()],
    skipped
  };
}

async function loadWorkspacesAndSnapshots() {
  const saved = await chrome.storage.local.get(["savedWorkspaces", "autoSnapshots"]);
  return {
    workspaces: Array.isArray(saved.savedWorkspaces) ? saved.savedWorkspaces : [],
    snapshots: Array.isArray(saved.autoSnapshots) ? saved.autoSnapshots : []
  };
}

function renderWorkspaces(workspaces, snapshots = []) {
  workspaceList.replaceChildren();
  if (!workspaces.length) {
    const empty = document.createElement("p");
    empty.className = "workspace-empty";
    empty.textContent = "No saved workspaces yet.";
    workspaceList.append(empty);
  } else {
    for (const workspace of [...workspaces].sort((a, b) => b.savedAt - a.savedAt)) {
      const item = document.createElement("div");
      item.className = "workspace-item";
      const heading = document.createElement("div");
      heading.className = "workspace-heading";
      const title = document.createElement("strong");
      title.textContent = workspace.name;
      const detail = document.createElement("small");
      const count = workspace.tabs?.length ?? 0;
      const gCount = workspace.groups?.length ?? 0;
      detail.textContent = `${count} tab${count === 1 ? "" : "s"}${gCount ? ` · ${gCount} grp` : ""}`;
      heading.append(title, detail);

      const preview = document.createElement("div");
      preview.className = "workspace-preview";
      preview.hidden = true;
      for (const tab of workspace.tabs ?? []) {
        const link = document.createElement("a");
        link.href = tab.url;
        link.textContent = tab.title || tab.url;
        link.title = tab.url;
        link.addEventListener("click", async (event) => {
          event.preventDefault();
          await chrome.tabs.create({ url: tab.url, active: true });
        });
        preview.append(link);
      }

      const actions = document.createElement("div");
      actions.className = "workspace-actions";
      const restore = document.createElement("button");
      restore.type = "button";
      restore.textContent = "New win";
      restore.title = "Restore workspace in a new window";
      restore.addEventListener("click", () => restoreWorkspace(workspace, false, null));

      const restoreSleep = document.createElement("button");
      restoreSleep.type = "button";
      restoreSleep.className = "secondary";
      restoreSleep.textContent = "Sleep";
      restoreSleep.title = "Restore workspace in a new window with inactive tabs sleeping";
      restoreSleep.addEventListener("click", () => restoreWorkspace(workspace, false, true));

      const merge = document.createElement("button");
      merge.type = "button";
      merge.className = "secondary";
      merge.textContent = "Merge";
      merge.title = "Open workspace tabs and groups in the current window";
      merge.addEventListener("click", () => restoreWorkspace(workspace, true, null));

      const inspect = document.createElement("button");
      inspect.type = "button";
      inspect.className = "secondary";
      inspect.textContent = "View";
      inspect.title = "Inspect tabs in this workspace";
      inspect.addEventListener("click", () => { preview.hidden = !preview.hidden; });

      const copyMd = document.createElement("button");
      copyMd.type = "button";
      copyMd.className = "secondary";
      copyMd.textContent = "MD";
      copyMd.title = "Copy workspace links as Markdown";
      copyMd.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(workspaceToMarkdown(workspace));
          status.textContent = `Copied “${workspace.name}” as Markdown.`;
        } catch {
          status.textContent = "Could not copy Markdown to clipboard.";
        }
      });

      const update = document.createElement("button");
      update.type = "button";
      update.className = "secondary";
      update.textContent = "Update";
      update.addEventListener("click", () => updateWorkspace(workspace));

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "secondary";
      remove.textContent = "Del";
      remove.title = "Delete workspace";
      remove.addEventListener("click", () => deleteWorkspace(workspace));

      actions.append(restore, restoreSleep, merge, inspect, copyMd, update, remove);
      item.append(heading, actions, preview);
      workspaceList.append(item);
    }
  }

  snapshotCount.textContent = String(snapshots.length);
  popupSnapshotList.replaceChildren();
  if (!snapshots.length) {
    const empty = document.createElement("p");
    empty.className = "workspace-empty";
    empty.textContent = "No auto-snapshots yet. Enable them in Settings.";
    popupSnapshotList.append(empty);
  } else {
    for (const snap of snapshots) {
      const row = document.createElement("div");
      row.className = "snapshot-row";
      const label = document.createElement("span");
      label.textContent = `${new Date(snap.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${snap.windowCount}w / ${snap.tabCount}t`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "secondary";
      btn.textContent = "Restore";
      btn.addEventListener("click", async () => {
        try {
          const result = await chrome.runtime.sendMessage({ type: "restore-auto-snapshot", snapshotId: snap.id });
          if (result?.error) throw new Error(result.error);
          status.textContent = `Restored ${result.windows} window${result.windows === 1 ? "" : "s"} (${result.tabs} tabs, sleeping).`;
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : "Could not restore snapshot.";
        }
      });
      row.append(label, btn);
      popupSnapshotList.append(row);
    }
  }
}

async function refreshWorkspaces() {
  const { workspaces, snapshots } = await loadWorkspacesAndSnapshots();
  renderWorkspaces(workspaces, snapshots);
}

async function saveWorkspace(name, existingId = null) {
  const snapshot = await captureCurrentWorkspace(name);
  const { workspaces } = await loadWorkspacesAndSnapshots();
  if (existingId) {
    const index = workspaces.findIndex((workspace) => workspace.id === existingId);
    if (index < 0) throw new Error("That workspace was removed. Refresh the popup and try again.");
    snapshot.id = existingId;
    workspaces[index] = snapshot;
  } else {
    if (workspaces.some((workspace) => workspace.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      throw new Error("A workspace with that name already exists. Use its Update button instead.");
    }
    workspaces.push(snapshot);
  }
  await chrome.storage.local.set({ savedWorkspaces: workspaces });
  await refreshWorkspaces();
  const skippedMessage = snapshot.skipped ? ` Skipped ${snapshot.skipped} unsupported tab${snapshot.skipped === 1 ? "" : "s"}.` : "";
  status.textContent = `${existingId ? "Workspace updated" : "Workspace saved"}.${skippedMessage}`;
}

async function updateWorkspace(workspace) {
  try {
    await saveWorkspace(workspace.name, workspace.id);
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not update workspace.";
  }
}

async function deleteWorkspace(workspace) {
  try {
    const { workspaces } = await loadWorkspacesAndSnapshots();
    await chrome.storage.local.set({
      savedWorkspaces: workspaces.filter((item) => item.id !== workspace.id)
    });
    await refreshWorkspaces();
    status.textContent = `Deleted “${workspace.name}”.`;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not delete workspace.";
  }
}

async function restoreWorkspace(workspace, mergeIntoCurrent = false, sleepInactive = null) {
  try {
    const targetWindowId = mergeIntoCurrent ? await currentWindowId() : null;
    const result = await chrome.runtime.sendMessage({
      type: "restore-workspace",
      workspace,
      targetWindowId,
      sleepInactive
    });
    if (result?.error) throw new Error(result.error);
    const destination = mergeIntoCurrent ? "into the current window" : "in a new window";
    const sleptNote = result.slept ? ` (${result.slept} sleeping)` : "";
    status.textContent = `Restored “${workspace.name}” ${destination}${sleptNote}.${result.skipped ? ` Skipped ${result.skipped} unsupported.` : ""}`;
    await refreshUndoState();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not restore workspace.";
  }
}

async function setCollapsed(collapsed) {
  const windowId = await currentWindowId();
  const groups = await chrome.tabGroups.query({ windowId });
  await Promise.all(groups.map((group) => chrome.tabGroups.update(group.id, { collapsed })));
  status.textContent = `${collapsed ? "Collapsed" : "Expanded"} ${groups.length} group${groups.length === 1 ? "" : "s"}.`;
}

async function refreshUndoState() {
  try {
    const windowId = await currentWindowId();
    const state = await chrome.runtime.sendMessage({ type: "get-undo-state", windowId });
    if (state?.available) {
      undoButton.hidden = false;
      const labels = {
        group: "group",
        ungroup: "ungroup",
        consolidate: "pull matching",
        "merge-workspace": "workspace merge",
        "merge-windows": "window merge"
      };
      const actionLabel = labels[state.action] ?? "action";
      const countSuffix = state.count > 1 ? ` (${state.count})` : "";
      undoButton.textContent = `Undo last ${actionLabel}${countSuffix}`;
    } else {
      undoButton.hidden = true;
    }
  } catch {
    undoButton.hidden = true;
  }
}

async function showDuplicateReview() {
  const windowId = await currentWindowId();
  const scope = duplicateScope.value === "all" ? "all" : "current";
  const matchMode = normalizeDuplicateMatchMode(duplicateMatchMode.value);
  const tabs = scope === "all"
    ? await chrome.tabs.query({})
    : await chrome.tabs.query({ windowId });
  const metadata = await chrome.storage.local.get(["tabOpenOrder"]);
  const order = metadata.tabOpenOrder ?? {};
  const byKey = new Map();

  for (const tab of tabs) {
    if (!tab.url || tab.id === undefined) continue;
    const key = duplicateKeyForUrl(tab.url, matchMode);
    if (!key) continue;
    const copies = byKey.get(key) ?? [];
    copies.push(tab);
    byKey.set(key, copies);
  }

  duplicateList.replaceChildren();
  let duplicateCount = 0;
  for (const [, copies] of byKey) {
    if (copies.length < 2) continue;
    copies.sort((a, b) => compareTabs(a, b, "opened-newest", order));
    const keeper = selectDuplicateKeeper(copies, windowId, order);

    for (const tab of copies) {
      if (tab.id === undefined) continue;
      duplicateCount += 1;
      const row = document.createElement("div");
      row.className = "duplicate-item";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = String(tab.id);
      checkbox.dataset.defaultChecked = String(tab.id !== keeper.id);
      checkbox.checked = tab.id !== keeper.id;
      const text = document.createElement("span");
      const titleBtn = document.createElement("button");
      titleBtn.type = "button";
      titleBtn.className = "duplicate-title-btn";
      titleBtn.textContent = tab.title || tab.url;
      titleBtn.title = "Jump to this tab";
      titleBtn.addEventListener("click", async () => {
        if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
        await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      });
      const detail = document.createElement("small");
      const prefixes = [];
      if (scope === "all" && tab.windowId !== windowId) prefixes.push("Other window");
      if (tab.pinned) prefixes.push("Pinned");
      const prefix = prefixes.length ? `${prefixes.join(" · ")} · ` : "";
      detail.textContent = tab.id === keeper.id ? `${prefix}Keep by default` : `${prefix}${tab.url}`;
      text.append(titleBtn, detail);
      row.append(checkbox, text);
      duplicateList.append(row);
    }
  }

  if (!duplicateCount) {
    const empty = document.createElement("p");
    empty.className = "workspace-empty";
    empty.textContent = scope === "all"
      ? "No duplicate URLs found across open windows."
      : "No duplicate URLs found in this window.";
    duplicateList.append(empty);
  }
  document.querySelector("#close-duplicates").disabled = duplicateCount === 0;
}

for (const tabBtn of document.querySelectorAll(".tab-btn")) {
  tabBtn.addEventListener("click", () => switchTab(tabBtn.id.replace("tab-btn-", "")));
}

pauseSelect.addEventListener("change", async () => {
  try {
    const durationMinutes = Number(pauseSelect.value);
    const result = await chrome.runtime.sendMessage({ type: "set-pause-state", durationMinutes });
    if (result?.error) throw new Error(result.error);
    await refreshPauseState();
    status.textContent = result.paused ? "Auto-grouping paused." : "Auto-grouping resumed.";
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not update pause state.";
  }
});

document.querySelector("#quick-group-domain").addEventListener("click", async () => {
  if (!activeTabContext) return;
  try {
    const result = await chrome.runtime.sendMessage({
      type: "group-single-domain",
      windowId: activeTabContext.windowId,
      tab: activeTabContext.tab
    });
    if (result?.error) throw new Error(result.error);
    status.textContent = result.grouped ? `Grouped tabs for ${result.title}.` : "This domain is currently excluded.";
    await refreshStatsAndActiveTab();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not group domain.";
  }
});

quickExcludeBtn.addEventListener("click", async () => {
  if (!activeTabContext) return;
  try {
    const action = activeTabContext.isExcluded ? "clear" : "exclude";
    await chrome.runtime.sendMessage({
      type: "quick-domain-rule",
      action,
      domain: activeTabContext.host,
      windowId: activeTabContext.windowId
    });
    status.textContent = action === "exclude"
      ? `Excluded ${activeTabContext.host} from grouping.`
      : `Removed exclusion for ${activeTabContext.host}.`;
    await refreshStatsAndActiveTab();
    await refreshUndoState();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not update domain rule.";
  }
});

quickCombineBtn.addEventListener("click", async () => {
  if (!activeTabContext) return;
  try {
    const action = activeTabContext.hasCombine ? "clear" : "combine";
    await chrome.runtime.sendMessage({
      type: "quick-domain-rule",
      action,
      domain: activeTabContext.base,
      windowId: activeTabContext.windowId
    });
    status.textContent = action === "combine"
      ? `Combined subdomains under ${activeTabContext.base}.`
      : `Stopped combining subdomains under ${activeTabContext.base}.`;
    await refreshStatsAndActiveTab();
    await refreshUndoState();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not update combine rule.";
  }
});

quickColorSelect.addEventListener("change", async () => {
  if (!activeTabContext) return;
  try {
    await chrome.runtime.sendMessage({
      type: "quick-domain-rule",
      action: "color",
      domain: activeTabContext.colorKey,
      color: quickColorSelect.value
    });
    status.textContent = quickColorSelect.value
      ? `Set ${activeTabContext.colorKey} color to ${quickColorSelect.value}.`
      : `Cleared custom color for ${activeTabContext.colorKey}.`;
    await refreshStatsAndActiveTab();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not update color.";
  }
});

const groupButton = document.querySelector("#group-tabs");
groupButton.addEventListener("click", async () => {
  groupButton.disabled = true;
  status.textContent = "Grouping tabs…";
  try {
    const result = await chrome.runtime.sendMessage({ type: "group-window", windowId: await currentWindowId() });
    status.textContent = result?.error ? result.error : `Grouped tabs into ${result.groups} group${result.groups === 1 ? "" : "s"}.`;
    await refreshUndoState();
    await refreshStatsAndActiveTab();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not group tabs.";
  } finally {
    groupButton.disabled = false;
  }
});

document.querySelector("#collapse-groups").addEventListener("click", () => setCollapsed(true).catch((error) => { status.textContent = error.message; }));
document.querySelector("#expand-groups").addEventListener("click", () => setCollapsed(false).catch((error) => { status.textContent = error.message; }));
document.querySelector("#ungroup-tabs").addEventListener("click", async () => {
  try {
    const result = await chrome.runtime.sendMessage({ type: "ungroup-window", windowId: await currentWindowId() });
    if (result?.error) throw new Error(result.error);
    status.textContent = result.ungrouped
      ? `Ungrouped ${result.ungrouped} tab${result.ungrouped === 1 ? "" : "s"}.`
      : "No grouped tabs in this window.";
    await refreshUndoState();
    await refreshStatsAndActiveTab();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not ungroup tabs.";
  }
});
document.querySelector("#sleep-tabs").addEventListener("click", async () => {
  try {
    const result = await chrome.runtime.sendMessage({ type: "sleep-inactive-tabs", windowId: await currentWindowId() });
    if (result?.error) throw new Error(result.error);
    status.textContent = result.slept
      ? `Put ${result.slept} inactive tab${result.slept === 1 ? "" : "s"} to sleep to free memory.`
      : "No eligible inactive tabs to sleep.";
    await refreshStatsAndActiveTab();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not sleep inactive tabs.";
  }
});
document.querySelector("#group-all-windows").addEventListener("click", async () => {
  try {
    const result = await chrome.runtime.sendMessage({ type: "apply-rules-all-windows" });
    if (result?.error) throw new Error(result.error);
    status.textContent = `Grouped across ${result.windows} window${result.windows === 1 ? "" : "s"} (${result.groups} groups).`;
    await refreshUndoState();
    await refreshStatsAndActiveTab();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not group all windows.";
  }
});
document.querySelector("#consolidate-domains").addEventListener("click", async () => {
  try {
    const result = await chrome.runtime.sendMessage({ type: "consolidate-domains", windowId: await currentWindowId() });
    if (result?.error) throw new Error(result.error);
    status.textContent = result.moved
      ? `Pulled ${result.moved} matching tab${result.moved === 1 ? "" : "s"} from other windows and grouped.`
      : "No matching tabs found in other windows.";
    await refreshUndoState();
    await refreshStatsAndActiveTab();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not consolidate domains.";
  }
});

undoButton.addEventListener("click", async () => {
  undoButton.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: "undo-window-action", windowId: await currentWindowId() });
    if (result?.error) throw new Error(result.error);
    status.textContent = "Restored previous tab groups.";
    await refreshUndoState();
    await refreshStatsAndActiveTab();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not undo last action.";
  } finally {
    undoButton.disabled = false;
  }
});

duplicateScope.addEventListener("change", () => showDuplicateReview().catch((error) => { status.textContent = error.message; }));
duplicateMatchMode.addEventListener("change", () => showDuplicateReview().catch((error) => { status.textContent = error.message; }));
document.querySelector("#dup-select-all").addEventListener("click", () => {
  for (const input of duplicateList.querySelectorAll("input[type='checkbox']")) input.checked = true;
});
document.querySelector("#dup-select-defaults").addEventListener("click", () => {
  for (const input of duplicateList.querySelectorAll("input[type='checkbox']")) {
    input.checked = input.dataset.defaultChecked === "true";
  }
});
document.querySelector("#open-options").addEventListener("click", () => chrome.runtime.openOptionsPage());
document.querySelector("#open-sidepanel").addEventListener("click", async () => {
  try {
    if (!chrome.sidePanel?.open) {
      status.textContent = "Side Panel API is not supported in this browser version.";
      return;
    }
    const windowId = cachedWindowId ?? await currentWindowId();
    await chrome.sidePanel.open({ windowId });
    window.close();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not open side panel.";
  }
});

workspaceForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = workspaceName.value.trim();
  if (!name) {
    status.textContent = "Enter a name for this workspace.";
    return;
  }
  const saveButton = document.querySelector("#save-workspace");
  saveButton.disabled = true;
  try {
    await saveWorkspace(name);
    workspaceName.value = "";
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not save workspace.";
  } finally {
    saveButton.disabled = false;
  }
});

document.querySelector("#close-duplicates").addEventListener("click", async () => {
  const ids = [...duplicateList.querySelectorAll("input:checked")].map((input) => Number(input.value));
  if (!ids.length) {
    status.textContent = "No duplicate tabs selected.";
    return;
  }
  const openTabs = await chrome.tabs.query({});
  const openIds = new Set(openTabs.map((tab) => tab.id));
  const closable = ids.filter((id) => openIds.has(id));
  if (!closable.length) {
    status.textContent = "Selected duplicate tabs were already closed.";
    await showDuplicateReview();
    return;
  }
  await chrome.tabs.remove(closable);
  status.textContent = `Closed ${closable.length} selected duplicate tab${closable.length === 1 ? "" : "s"}.`;
  await showDuplicateReview();
  await refreshStatsAndActiveTab();
});

sortSelect.addEventListener("change", async () => {
  await chrome.storage.local.set({ sortMode: sortSelect.value });
  await chrome.runtime.sendMessage({ type: "sort-all-groups" });
  status.textContent = sortSelect.value === "manual"
    ? "Manual order saved. Automatic sorting is off for groups using this default."
    : "Default sort preference saved and applied to groups without a custom order.";
});

(async () => {
  try {
    const { sortMode } = await chrome.storage.local.get("sortMode");
    sortSelect.value = normalizeSortMode(sortMode);
  } catch (error) {
    console.warn("Could not load sort mode", error);
  }
  await Promise.all([
    refreshStatsAndActiveTab(),
    refreshPauseState(),
    refreshUndoState(),
    refreshWorkspaces().catch((error) => {
      status.textContent = error instanceof Error ? error.message : "Could not load saved workspaces.";
    })
  ]);
})();
