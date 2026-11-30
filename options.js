const ruleList = document.querySelector("#rule-list");
const colorList = document.querySelector("#color-list");
const customGroupList = document.querySelector("#custom-group-list");
const statusMessage = document.querySelector("#status");

const STARTER_PRESETS = {
  google: {
    name: "Google",
    color: "blue",
    patterns: ["mail.google.com", "docs.google.com", "drive.google.com", "calendar.google.com", "meet.google.com"]
  },
  dev: {
    name: "Dev",
    color: "purple",
    patterns: ["github.com", "gitlab.com", "stackoverflow.com", "developer.mozilla.org", "localhost"]
  },
  social: {
    name: "Social",
    color: "pink",
    patterns: ["reddit.com", "x.com", "twitter.com", "youtube.com", "linkedin.com"]
  },
  shopping: {
    name: "Shopping",
    color: "orange",
    patterns: ["amazon.com", "ebay.com", "etsy.com"]
  }
};

function cleanDomain(value) {
  const normalized = normalizedRuleDomain(value);
  if (!isValidRuleHost(normalized)) return "";
  if (normalized === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(normalized)) return normalized;
  try {
    return new URL(`https://${normalized}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

async function readSettings() {
  return chrome.storage.local.get([
    "domainRules",
    "customGroups",
    "domainColors",
    "newTabMode",
    "autoGroupNewTabs",
    "newTabPolicy",
    "minTabsPerGroup",
    "autoUngroupBelowMin",
    "regroupOnNavigation",
    "protectManualGroups",
    "combineSubdomainsByDefault",
    "autoColorGroups",
    "titleStyle",
    "showTabCount",
    "groupOrderMode",
    "ungroupedPosition",
    "autoCollapseInactive",
    "keepAudibleGroupsExpanded"
  ]);
}

const newTabModeSelect = document.querySelector("#new-tab-mode");
const minTabsSelect = document.querySelector("#min-tabs-per-group");
const autoUngroupCheckbox = document.querySelector("#auto-ungroup-below-min");
const regroupOnNavCheckbox = document.querySelector("#regroup-on-navigation");
const protectManualGroupsCheckbox = document.querySelector("#protect-manual-groups");
const combineSubdomainsCheckbox = document.querySelector("#combine-subdomains-default");
const autoColorCheckbox = document.querySelector("#auto-color-groups");
const titleStyleSelect = document.querySelector("#title-style");
const showTabCountCheckbox = document.querySelector("#show-tab-count");
const groupOrderModeSelect = document.querySelector("#group-order-mode");
const ungroupedPositionSelect = document.querySelector("#ungrouped-position");
const autoCollapseCheckbox = document.querySelector("#auto-collapse-inactive");
const keepAudibleCheckbox = document.querySelector("#keep-audible-expanded");

async function loadNewTabSettings() {
  const settings = await readSettings();
  newTabModeSelect.value = normalizeNewTabMode(settings.newTabMode, settings.autoGroupNewTabs, settings.newTabPolicy);
  minTabsSelect.value = String(normalizeMinTabsPerGroup(settings.minTabsPerGroup));
  autoUngroupCheckbox.checked = Boolean(settings.autoUngroupBelowMin);
  regroupOnNavCheckbox.checked = Boolean(settings.regroupOnNavigation);
  protectManualGroupsCheckbox.checked = settings.protectManualGroups !== false;
  combineSubdomainsCheckbox.checked = Boolean(settings.combineSubdomainsByDefault);
  autoColorCheckbox.checked = Boolean(settings.autoColorGroups);
  titleStyleSelect.value = normalizeTitleStyle(settings.titleStyle);
  showTabCountCheckbox.checked = Boolean(settings.showTabCount);
  groupOrderModeSelect.value = normalizeGroupOrderMode(settings.groupOrderMode);
  ungroupedPositionSelect.value = normalizeUngroupedPosition(settings.ungroupedPosition);
  autoCollapseCheckbox.checked = Boolean(settings.autoCollapseInactive);
  keepAudibleCheckbox.checked = settings.keepAudibleGroupsExpanded !== false;
}

async function refreshGroups() {
  try {
    await chrome.runtime.sendMessage({ type: "refresh-existing-groups" });
  } catch {
    // Saved settings remain available and will be applied the next time the extension runs.
  }
}

function addDeleteButton(label, callback) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Remove";
  button.setAttribute("aria-label", `Remove ${label}`);
  button.addEventListener("click", callback);
  return button;
}

async function render() {
  const settings = await readSettings();
  ruleList.replaceChildren();
  colorList.replaceChildren();
  customGroupList.replaceChildren();

  for (const custom of settings.customGroups ?? []) {
    const row = document.createElement("li");
    const description = document.createElement("span");
    description.className = "color-item";
    const swatch = document.createElement("span");
    const color = GROUP_COLORS.includes(custom.color) ? custom.color : "grey";
    swatch.className = `color-swatch swatch-${color}`;
    swatch.setAttribute("aria-hidden", "true");
    const textWrap = document.createElement("span");
    const title = document.createElement("strong");
    title.textContent = custom.name;
    const patterns = document.createElement("span");
    patterns.className = "rule-patterns";
    patterns.textContent = ` — ${(custom.patterns ?? []).join(", ")}`;
    textWrap.append(title, patterns);
    description.append(swatch, textWrap);
    const actions = document.createElement("span");
    actions.className = "item-actions";
    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.textContent = "Edit";
    editButton.setAttribute("aria-label", `Edit ${custom.name}`);
    editButton.addEventListener("click", () => {
      document.querySelector("#custom-group-name").value = custom.name;
      document.querySelector("#custom-group-patterns").value = (custom.patterns ?? []).join(", ");
      document.querySelector("#custom-group-color").value = GROUP_COLORS.includes(custom.color) ? custom.color : "";
      document.querySelector("#custom-group-name").focus();
      statusMessage.textContent = `Editing custom group “${custom.name}”. Save to update.`;
    });
    actions.append(editButton, addDeleteButton(custom.name, async () => {
      const latest = await readSettings();
      await chrome.storage.local.set({
        customGroups: (latest.customGroups ?? []).filter((item) => item.name.toLowerCase() !== custom.name.toLowerCase())
      });
      await refreshGroups();
      await render();
      statusMessage.textContent = `Removed custom group “${custom.name}”.`;
    }));
    row.append(description, actions);
    customGroupList.append(row);
  }

  for (const rule of settings.domainRules ?? []) {
    const row = document.createElement("li");
    const description = document.createElement("span");
    description.textContent = `${rule.domain} — ${rule.action === "exclude" ? "exclude domain and subdomains" : "combine subdomains"}`;
    row.append(description, addDeleteButton(rule.domain, async () => {
      const latest = await readSettings();
      await chrome.storage.local.set({ domainRules: (latest.domainRules ?? []).filter((item) => !(item.domain === rule.domain && item.action === rule.action)) });
      await refreshGroups();
      await render();
    }));
    ruleList.append(row);
  }

  for (const [domain, color] of Object.entries(settings.domainColors ?? {})) {
    const row = document.createElement("li");
    const description = document.createElement("span");
    description.className = "color-item";
    const swatch = document.createElement("span");
    swatch.className = `color-swatch swatch-${GROUP_COLORS.includes(color) ? color : "grey"}`;
    swatch.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = `${domain} — ${color}`;
    description.append(swatch, label);
    row.append(description, addDeleteButton(domain, async () => {
      const latest = await readSettings();
      const colors = latest.domainColors ?? {};
      delete colors[domain];
      await chrome.storage.local.set({ domainColors: colors });
      await refreshGroups();
      await render();
    }));
    colorList.append(row);
  }
}

document.querySelector("#rule-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const domain = cleanDomain(document.querySelector("#rule-domain").value);
  const action = document.querySelector("#rule-action").value;
  if (!domain) {
    statusMessage.textContent = "Enter a valid domain, IP address, or localhost.";
    return;
  }

  const settings = await readSettings();
  const rules = (settings.domainRules ?? []).filter((rule) => rule.domain !== domain);
  rules.push({ domain, action });
  await chrome.storage.local.set({ domainRules: rules });
  document.querySelector("#rule-domain").value = "";
  statusMessage.textContent = "Rule saved. Click “Apply rules to open windows” or group tabs to update existing tabs.";
  await render();
});

document.querySelector("#apply-rules").addEventListener("click", async () => {
  const button = document.querySelector("#apply-rules");
  button.disabled = true;
  statusMessage.textContent = "Applying rules to open windows…";
  try {
    const result = await chrome.runtime.sendMessage({ type: "apply-rules-all-windows" });
    statusMessage.textContent = result?.error
      ? result.error
      : `Applied rules across ${result.windows} window${result.windows === 1 ? "" : "s"} (${result.groups} domain groups).`;
  } catch (error) {
    statusMessage.textContent = error instanceof Error ? error.message : "Could not apply rules.";
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#color-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const domain = cleanDomain(document.querySelector("#color-domain").value);
  const color = document.querySelector("#group-color").value;
  if (!domain) {
    statusMessage.textContent = "Enter a valid group domain, IP address, or localhost.";
    return;
  }

  const settings = await readSettings();
  const colors = settings.domainColors ?? {};
  if (color && GROUP_COLORS.includes(color)) colors[domain] = color;
  else delete colors[domain];
  await chrome.storage.local.set({ domainColors: colors });
  document.querySelector("#color-domain").value = "";
  statusMessage.textContent = "Color saved and applied.";
  await refreshGroups();
  await render();
});

newTabModeSelect.addEventListener("change", async () => {
  const newTabMode = normalizeNewTabMode(newTabModeSelect.value);
  await chrome.storage.local.set({
    newTabSettingsSchemaVersion: 3,
    newTabMode,
    autoGroupNewTabs: newTabMode === "auto-group"
  });
  const messages = {
    "auto-group": "New tabs will be automatically grouped by destination domain.",
    "keep-ungrouped": "New tabs will stay ungrouped and break out of their opener’s group.",
    off: "New-tab handling is off; Chrome will handle new tabs normally."
  };
  statusMessage.textContent = messages[newTabMode];
});

minTabsSelect.addEventListener("change", async () => {
  const minTabsPerGroup = normalizeMinTabsPerGroup(minTabsSelect.value);
  await chrome.storage.local.set({ minTabsPerGroup });
  statusMessage.textContent = minTabsPerGroup === 1
    ? "Groups will be created starting from 1 tab."
    : `Groups will require at least ${minTabsPerGroup} matching tabs.`;
});

autoUngroupCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ autoUngroupBelowMin: autoUngroupCheckbox.checked });
  statusMessage.textContent = autoUngroupCheckbox.checked
    ? "Extension-managed groups below the minimum tab count will auto-ungroup."
    : "Existing groups will stay intact even if tabs are closed.";
});

regroupOnNavCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ regroupOnNavigation: regroupOnNavCheckbox.checked });
  statusMessage.textContent = regroupOnNavCheckbox.checked
    ? "Tabs navigating to another domain will automatically move to the matching group."
    : "Same-tab navigation will keep tabs in their current group.";
});

protectManualGroupsCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ protectManualGroups: protectManualGroupsCheckbox.checked });
  statusMessage.textContent = protectManualGroupsCheckbox.checked
    ? "Manually created tab groups will be left untouched when grouping."
    : "Manual Group tabs by domain may move tabs out of manually created groups.";
});

combineSubdomainsCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ combineSubdomainsByDefault: combineSubdomainsCheckbox.checked });
  statusMessage.textContent = combineSubdomainsCheckbox.checked
    ? "Subdomains will combine by base domain by default on future grouping."
    : "Subdomains will group by full hostname unless a combine rule applies.";
});

autoColorCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ autoColorGroups: autoColorCheckbox.checked });
  await refreshGroups();
  statusMessage.textContent = autoColorCheckbox.checked
    ? "Automatic consistent group colors enabled and applied."
    : "Groups without a custom color will default to grey.";
});

titleStyleSelect.addEventListener("change", async () => {
  const titleStyle = normalizeTitleStyle(titleStyleSelect.value);
  await chrome.storage.local.set({ titleStyle });
  await refreshGroups();
  statusMessage.textContent = "Group title format saved and applied.";
});

showTabCountCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ showTabCount: showTabCountCheckbox.checked });
  await refreshGroups();
  statusMessage.textContent = showTabCountCheckbox.checked
    ? "Tab counts enabled in extension-managed group titles."
    : "Tab counts removed from extension-managed group titles.";
});

groupOrderModeSelect.addEventListener("change", async () => {
  const groupOrderMode = normalizeGroupOrderMode(groupOrderModeSelect.value);
  await chrome.storage.local.set({ groupOrderMode });
  await chrome.runtime.sendMessage({ type: "arrange-all-windows" }).catch(() => {});
  statusMessage.textContent = "Group strip order saved and applied.";
});

ungroupedPositionSelect.addEventListener("change", async () => {
  const ungroupedPosition = normalizeUngroupedPosition(ungroupedPositionSelect.value);
  await chrome.storage.local.set({ ungroupedPosition });
  await chrome.runtime.sendMessage({ type: "arrange-all-windows" }).catch(() => {});
  statusMessage.textContent = "Ungrouped tab position saved and applied.";
});

autoCollapseCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ autoCollapseInactive: autoCollapseCheckbox.checked });
  statusMessage.textContent = autoCollapseCheckbox.checked
    ? "Focus Mode enabled: inactive groups will collapse when you switch tabs."
    : "Focus Mode disabled.";
});

keepAudibleCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ keepAudibleGroupsExpanded: keepAudibleCheckbox.checked });
  statusMessage.textContent = keepAudibleCheckbox.checked
    ? "Groups playing audio will stay expanded in Focus Mode."
    : "Focus Mode will also collapse groups playing audio.";
});

async function saveCustomGroup(name, patterns, color) {
  const cleanName = String(name ?? "").trim();
  const cleanPatterns = [...new Set(patterns.map((item) => normalizedPattern(item)).filter(Boolean))];
  if (!cleanName || !cleanPatterns.length) {
    statusMessage.textContent = "Enter a group name and at least one valid domain or URL pattern.";
    return;
  }
  const settings = await readSettings();
  const next = (settings.customGroups ?? []).filter((item) => item.name.toLowerCase() !== cleanName.toLowerCase());
  next.push({
    name: cleanName,
    color: GROUP_COLORS.includes(color) ? color : "",
    patterns: cleanPatterns
  });
  await chrome.storage.local.set({ customGroups: next });
  await refreshGroups();
  await render();
  statusMessage.textContent = `Saved custom group “${cleanName}”. Click “Apply rules to open windows” to regroup open tabs.`;
}

document.querySelector("#custom-group-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const nameInput = document.querySelector("#custom-group-name");
  const patternsInput = document.querySelector("#custom-group-patterns");
  const colorSelect = document.querySelector("#custom-group-color");
  await saveCustomGroup(nameInput.value, patternsInput.value.split(/[\n,]+/), colorSelect.value);
  nameInput.value = "";
  patternsInput.value = "";
});

for (const button of document.querySelectorAll(".preset-btn")) {
  button.addEventListener("click", async () => {
    const preset = STARTER_PRESETS[button.dataset.preset];
    if (preset) await saveCustomGroup(preset.name, preset.patterns, preset.color);
  });
}

document.querySelector("#export-backup").addEventListener("click", async () => {
  try {
    const all = await chrome.storage.local.get(null);
    const payload = buildBackupPayload(all);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `domain-tab-grouper-backup-${stamp}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    statusMessage.textContent = `Exported backup (${payload.savedWorkspaces.length} workspace${payload.savedWorkspaces.length === 1 ? "" : "s"}).`;
  } catch (error) {
    statusMessage.textContent = error instanceof Error ? error.message : "Could not export backup.";
  }
});

const importFileInput = document.querySelector("#import-backup-file");
document.querySelector("#import-backup").addEventListener("click", () => {
  importFileInput.value = "";
  importFileInput.click();
});

importFileInput.addEventListener("change", async () => {
  const file = importFileInput.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const sanitized = sanitizeBackupPayload(parsed);
    const mergeWorkspaces = document.querySelector("#merge-imported-workspaces").checked;
    if (mergeWorkspaces) {
      const existing = (await chrome.storage.local.get("savedWorkspaces")).savedWorkspaces ?? [];
      const byName = new Map(existing.map((ws) => [ws.name.toLocaleLowerCase(), ws]));
      for (const ws of sanitized.savedWorkspaces) {
        byName.set(ws.name.toLocaleLowerCase(), ws);
      }
      sanitized.savedWorkspaces = [...byName.values()];
    }
    await chrome.storage.local.set(sanitized);
    await loadNewTabSettings();
    await render();
    await refreshGroups();
    statusMessage.textContent = `Imported settings, ${sanitized.domainRules.length} rules, ${sanitized.customGroups.length} custom groups, and ${sanitized.savedWorkspaces.length} workspaces.`;
  } catch (error) {
    statusMessage.textContent = error instanceof Error ? `Import failed: ${error.message}` : "Could not import backup file.";
  }
});

loadNewTabSettings();
render();
