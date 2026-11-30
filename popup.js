const status = document.querySelector("#status");
const sortSelect = document.querySelector("#sort-mode");
const duplicatePanel = document.querySelector("#duplicates");
const duplicateList = document.querySelector("#duplicate-list");
const duplicateScope = document.querySelector("#duplicate-scope");
const duplicateMatchMode = document.querySelector("#duplicate-match-mode");
const undoButton = document.querySelector("#undo-action");
const workspaceList = document.querySelector("#workspace-list");
const workspaceForm = document.querySelector("#workspace-form");
const workspaceName = document.querySelector("#workspace-name");

async function currentWindowId() {
  const current = await chrome.windows.getCurrent();
  if (current.id === undefined) throw new Error("Could not find the current window.");
  return current.id;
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

async function loadWorkspaces() {
  const { savedWorkspaces = [] } = await chrome.storage.local.get("savedWorkspaces");
  return Array.isArray(savedWorkspaces) ? savedWorkspaces : [];
}

function renderWorkspaces(workspaces) {
  workspaceList.replaceChildren();
  if (!workspaces.length) {
    const empty = document.createElement("p");
    empty.className = "workspace-empty";
    empty.textContent = "No saved workspaces yet.";
    workspaceList.append(empty);
    return;
  }

  for (const workspace of [...workspaces].sort((a, b) => b.savedAt - a.savedAt)) {
    const item = document.createElement("div");
    item.className = "workspace-item";
    const heading = document.createElement("div");
    heading.className = "workspace-heading";
    const title = document.createElement("strong");
    title.textContent = workspace.name;
    const detail = document.createElement("small");
    const count = workspace.tabs?.length ?? 0;
    detail.textContent = `${count} tab${count === 1 ? "" : "s"}`;
    heading.append(title, detail);

    const actions = document.createElement("div");
    actions.className = "workspace-actions";
    const restore = document.createElement("button");
    restore.type = "button";
    restore.textContent = "New win";
    restore.title = "Restore workspace in a new window";
    restore.addEventListener("click", () => restoreWorkspace(workspace, false));
    const merge = document.createElement("button");
    merge.type = "button";
    merge.className = "secondary";
    merge.textContent = "Merge";
    merge.title = "Open workspace tabs and groups in the current window";
    merge.addEventListener("click", () => restoreWorkspace(workspace, true));
    const update = document.createElement("button");
    update.type = "button";
    update.className = "secondary";
    update.textContent = "Update";
    update.addEventListener("click", () => updateWorkspace(workspace));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary";
    remove.textContent = "Delete";
    remove.addEventListener("click", () => deleteWorkspace(workspace));
    actions.append(restore, merge, update, remove);
    item.append(heading, actions);
    workspaceList.append(item);
  }
}

async function refreshWorkspaces() {
  renderWorkspaces(await loadWorkspaces());
}

async function saveWorkspace(name, existingId = null) {
  const snapshot = await captureCurrentWorkspace(name);
  const workspaces = await loadWorkspaces();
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
    const workspaces = await loadWorkspaces();
    await chrome.storage.local.set({
      savedWorkspaces: workspaces.filter((item) => item.id !== workspace.id)
    });
    await refreshWorkspaces();
    status.textContent = `Deleted “${workspace.name}”.`;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not delete workspace.";
  }
}

async function restoreWorkspace(workspace, mergeIntoCurrent = false) {
  try {
    const targetWindowId = mergeIntoCurrent ? await currentWindowId() : null;
    const result = await chrome.runtime.sendMessage({ type: "restore-workspace", workspace, targetWindowId });
    if (result?.error) throw new Error(result.error);
    const destination = mergeIntoCurrent ? "into the current window" : "in a new window";
    status.textContent = `Restored “${workspace.name}” ${destination}.${result.skipped ? ` Skipped ${result.skipped} unsupported tab${result.skipped === 1 ? "" : "s"}.` : ""}`;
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
      undoButton.textContent = state.action === "ungroup" ? "Undo last ungroup" : "Undo last group";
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
      const row = document.createElement("label");
      row.className = "duplicate-item";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = String(tab.id);
      checkbox.checked = tab.id !== keeper.id;
      const text = document.createElement("span");
      const title = document.createElement("strong");
      title.textContent = tab.title || tab.url;
      const detail = document.createElement("small");
      const prefixes = [];
      if (scope === "all" && tab.windowId !== windowId) prefixes.push("Other window");
      if (tab.pinned) prefixes.push("Pinned");
      const prefix = prefixes.length ? `${prefixes.join(" · ")} · ` : "";
      detail.textContent = tab.id === keeper.id ? `${prefix}Keep by default` : `${prefix}${tab.url}`;
      text.append(title, detail);
      row.append(checkbox, text);
      duplicateList.append(row);
    }
  }

  duplicatePanel.hidden = false;
  if (!duplicateCount) {
    const empty = document.createElement("p");
    empty.textContent = scope === "all"
      ? "No duplicate URLs found across open windows."
      : "No duplicate URLs found in this window.";
    duplicateList.append(empty);
  }
  document.querySelector("#close-duplicates").disabled = duplicateCount === 0;
  status.textContent = duplicateCount ? `Found ${duplicateCount} tabs in duplicate URL sets.` : "No duplicates found.";
}

const groupButton = document.querySelector("#group-tabs");
groupButton.addEventListener("click", async () => {
  groupButton.disabled = true;
  status.textContent = "Grouping tabs…";
  try {
    const result = await chrome.runtime.sendMessage({ type: "group-window", windowId: await currentWindowId() });
    status.textContent = result?.error ? result.error : `Grouped tabs into ${result.groups} domain group${result.groups === 1 ? "" : "s"}.`;
    await refreshUndoState();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not group tabs.";
  } finally {
    groupButton.disabled = false;
  }
});

document.querySelector("#collapse-groups").addEventListener("click", () => setCollapsed(true).catch((error) => status.textContent = error.message));
document.querySelector("#expand-groups").addEventListener("click", () => setCollapsed(false).catch((error) => status.textContent = error.message));
document.querySelector("#ungroup-tabs").addEventListener("click", async () => {
  try {
    const result = await chrome.runtime.sendMessage({ type: "ungroup-window", windowId: await currentWindowId() });
    if (result?.error) throw new Error(result.error);
    status.textContent = result.ungrouped
      ? `Ungrouped ${result.ungrouped} tab${result.ungrouped === 1 ? "" : "s"}.`
      : "No grouped tabs in this window.";
    await refreshUndoState();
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
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not sleep inactive tabs.";
  }
});
undoButton.addEventListener("click", async () => {
  undoButton.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ type: "undo-window-action", windowId: await currentWindowId() });
    if (result?.error) throw new Error(result.error);
    status.textContent = "Restored previous tab groups.";
    await refreshUndoState();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not undo last action.";
  } finally {
    undoButton.disabled = false;
  }
});
document.querySelector("#find-duplicates").addEventListener("click", () => showDuplicateReview().catch((error) => status.textContent = error.message));
duplicateScope.addEventListener("change", () => {
  if (!duplicatePanel.hidden) showDuplicateReview().catch((error) => status.textContent = error.message);
});
duplicateMatchMode.addEventListener("change", () => {
  if (!duplicatePanel.hidden) showDuplicateReview().catch((error) => status.textContent = error.message);
});
document.querySelector("#open-options").addEventListener("click", () => chrome.runtime.openOptionsPage());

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
    duplicatePanel.hidden = true;
    status.textContent = "Selected duplicate tabs were already closed.";
    return;
  }
  await chrome.tabs.remove(closable);
  duplicatePanel.hidden = true;
  status.textContent = `Closed ${closable.length} selected duplicate tab${closable.length === 1 ? "" : "s"}.`;
});

sortSelect.addEventListener("change", async () => {
  await chrome.storage.local.set({ sortMode: sortSelect.value });
  await chrome.runtime.sendMessage({ type: "sort-all-groups" });
  status.textContent = sortSelect.value === "manual"
    ? "Manual order saved. Drag tabs within a group to arrange them; automatic sorting is off for groups using this default."
    : "Default sort preference saved and applied to groups without a custom order.";
});

(async () => {
  try {
    const { sortMode } = await chrome.storage.local.get("sortMode");
    sortSelect.value = normalizeSortMode(sortMode);
  } catch (error) {
    console.warn("Could not load sort mode", error);
  }
  try {
    await refreshWorkspaces();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not load saved workspaces.";
  }
  await refreshUndoState();
})();
