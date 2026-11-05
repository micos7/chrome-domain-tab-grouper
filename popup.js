const status = document.querySelector("#status");
const sortSelect = document.querySelector("#sort-mode");
const duplicatePanel = document.querySelector("#duplicates");
const duplicateList = document.querySelector("#duplicate-list");

async function currentWindowId() {
  const current = await chrome.windows.getCurrent();
  if (current.id === undefined) throw new Error("Could not find the current window.");
  return current.id;
}

async function setCollapsed(collapsed) {
  const windowId = await currentWindowId();
  const groups = await chrome.tabGroups.query({ windowId });
  await Promise.all(groups.map((group) => chrome.tabGroups.update(group.id, { collapsed })));
  status.textContent = `${collapsed ? "Collapsed" : "Expanded"} ${groups.length} group${groups.length === 1 ? "" : "s"}.`;
}

async function showDuplicateReview() {
  const windowId = await currentWindowId();
  const tabs = await chrome.tabs.query({ windowId });
  const metadata = await chrome.storage.local.get(["tabOpenOrder"]);
  const order = metadata.tabOpenOrder ?? {};
  const byUrl = new Map();

  for (const tab of tabs) {
    if (!tab.url || tab.id === undefined) continue;
    const copies = byUrl.get(tab.url) ?? [];
    copies.push(tab);
    byUrl.set(tab.url, copies);
  }

  duplicateList.replaceChildren();
  let duplicateCount = 0;
  for (const [url, copies] of byUrl) {
    if (copies.length < 2) continue;
    copies.sort((a, b) => compareTabs(a, b, "opened-newest", order));
    const keeper = copies.find((tab) => tab.active) ?? copies[0];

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
      title.textContent = tab.title || url;
      const detail = document.createElement("small");
      detail.textContent = tab.id === keeper.id ? "Keep by default" : url;
      text.append(title, detail);
      row.append(checkbox, text);
      duplicateList.append(row);
    }
  }

  duplicatePanel.hidden = false;
  if (!duplicateCount) {
    const empty = document.createElement("p");
    empty.textContent = "No exact duplicate URLs found in this window.";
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
    status.textContent = result?.error ? result.error : `Grouped tabs into ${result.groups} domain groups.`;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Could not group tabs.";
  } finally {
    groupButton.disabled = false;
  }
});

document.querySelector("#collapse-groups").addEventListener("click", () => setCollapsed(true).catch((error) => status.textContent = error.message));
document.querySelector("#expand-groups").addEventListener("click", () => setCollapsed(false).catch((error) => status.textContent = error.message));
document.querySelector("#find-duplicates").addEventListener("click", () => showDuplicateReview().catch((error) => status.textContent = error.message));
document.querySelector("#open-options").addEventListener("click", () => chrome.runtime.openOptionsPage());

document.querySelector("#close-duplicates").addEventListener("click", async () => {
  const ids = [...duplicateList.querySelectorAll("input:checked")].map((input) => Number(input.value));
  if (!ids.length) {
    status.textContent = "No duplicate tabs selected.";
    return;
  }
  await chrome.tabs.remove(ids);
  duplicatePanel.hidden = true;
  status.textContent = `Closed ${ids.length} selected duplicate tab${ids.length === 1 ? "" : "s"}.`;
});

sortSelect.addEventListener("change", async () => {
  await chrome.storage.local.set({ sortMode: sortSelect.value });
  await chrome.runtime.sendMessage({ type: "sort-all-groups" });
  status.textContent = sortSelect.value === "manual"
    ? "Manual order saved. Drag tabs within a group to arrange them; automatic sorting is off for groups using this default."
    : "Default sort preference saved and applied to groups without a custom order.";
});

chrome.storage.local.get("sortMode").then(({ sortMode }) => {
  sortSelect.value = normalizeSortMode(sortMode);
});
