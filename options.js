const ruleList = document.querySelector("#rule-list");
const colorList = document.querySelector("#color-list");
const customGroupList = document.querySelector("#custom-group-list");
const statusMessage = document.querySelector("#status");

const STARTER_PRESETS = {
  google: {
    name: "Google",
    color: "blue",
    patterns: ["mail.google.com", "docs.google.com", "drive.google.com", "calendar.google.com", "meet.google.com"],
    sortMode: "",
    keepExpandedInFocusMode: false
  },
  dev: {
    name: "Dev",
    color: "purple",
    patterns: ["github.com", "gitlab.com", "stackoverflow.com", "developer.mozilla.org", "localhost"],
    sortMode: "",
    keepExpandedInFocusMode: false
  },
  social: {
    name: "Social",
    color: "pink",
    patterns: ["reddit.com", "x.com", "twitter.com", "youtube.com", "linkedin.com"],
    sortMode: "",
    keepExpandedInFocusMode: false
  },
  shopping: {
    name: "Shopping",
    color: "orange",
    patterns: ["amazon.com", "ebay.com", "etsy.com"],
    sortMode: "",
    keepExpandedInFocusMode: false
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
    "includePortForLocalhost",
    "combineSubdomainsByDefault",
    "autoColorGroups",
    "titleStyle",
    "showTabCount",
    "badgeMode",
    "groupOrderMode",
    "ungroupedPosition",
    "autoCollapseInactive",
    "keepAudibleGroupsExpanded",
    "syncSettingsEnabled",
    "autoSleepMinutes",
    "autoSleepProtectActiveGroup",
    "autoSleepOnCollapse",
    "autoSleepExcludeDomains",
    "autoSnapshotEnabled",
    "restoreWorkspacesSleeping",
    "autoSnapshots"
  ]);
}

const newTabModeSelect = document.querySelector("#new-tab-mode");
const minTabsSelect = document.querySelector("#min-tabs-per-group");
const autoUngroupCheckbox = document.querySelector("#auto-ungroup-below-min");
const regroupOnNavCheckbox = document.querySelector("#regroup-on-navigation");
const protectManualGroupsCheckbox = document.querySelector("#protect-manual-groups");
const includePortCheckbox = document.querySelector("#include-port-localhost");
const combineSubdomainsCheckbox = document.querySelector("#combine-subdomains-default");
const autoColorCheckbox = document.querySelector("#auto-color-groups");
const titleStyleSelect = document.querySelector("#title-style");
const badgeModeSelect = document.querySelector("#badge-mode");
const showTabCountCheckbox = document.querySelector("#show-tab-count");
const groupOrderModeSelect = document.querySelector("#group-order-mode");
const ungroupedPositionSelect = document.querySelector("#ungrouped-position");
const autoCollapseCheckbox = document.querySelector("#auto-collapse-inactive");
const keepAudibleCheckbox = document.querySelector("#keep-audible-expanded");
const syncSettingsCheckbox = document.querySelector("#sync-settings-enabled");
const autoSleepMinutesSelect = document.querySelector("#auto-sleep-minutes");
const autoSleepProtectCheckbox = document.querySelector("#auto-sleep-protect-active-group");
const autoSleepOnCollapseCheckbox = document.querySelector("#auto-sleep-on-collapse");
const autoSleepExcludeInput = document.querySelector("#auto-sleep-exclude-domains");
const restoreWorkspacesSleepingCheckbox = document.querySelector("#restore-workspaces-sleeping");
const autoSnapshotEnabledCheckbox = document.querySelector("#auto-snapshot-enabled");
const snapshotList = document.querySelector("#snapshot-list");
const ruleFilterInput = document.querySelector("#rule-filter");
const colorFilterInput = document.querySelector("#color-filter");
const testUrlInput = document.querySelector("#test-rule-url");
const testTitleInput = document.querySelector("#test-rule-title");
const ruleTestResult = document.querySelector("#rule-test-result");

async function loadNewTabSettings() {
  const settings = await readSettings();
  newTabModeSelect.value = normalizeNewTabMode(settings.newTabMode, settings.autoGroupNewTabs, settings.newTabPolicy);
  minTabsSelect.value = String(normalizeMinTabsPerGroup(settings.minTabsPerGroup));
  autoUngroupCheckbox.checked = Boolean(settings.autoUngroupBelowMin);
  regroupOnNavCheckbox.checked = Boolean(settings.regroupOnNavigation);
  protectManualGroupsCheckbox.checked = settings.protectManualGroups !== false;
  includePortCheckbox.checked = Boolean(settings.includePortForLocalhost);
  combineSubdomainsCheckbox.checked = Boolean(settings.combineSubdomainsByDefault);
  autoColorCheckbox.checked = Boolean(settings.autoColorGroups);
  titleStyleSelect.value = normalizeTitleStyle(settings.titleStyle);
  badgeModeSelect.value = normalizeBadgeMode(settings.badgeMode);
  showTabCountCheckbox.checked = Boolean(settings.showTabCount);
  groupOrderModeSelect.value = normalizeGroupOrderMode(settings.groupOrderMode);
  ungroupedPositionSelect.value = normalizeUngroupedPosition(settings.ungroupedPosition);
  autoCollapseCheckbox.checked = Boolean(settings.autoCollapseInactive);
  keepAudibleCheckbox.checked = settings.keepAudibleGroupsExpanded !== false;
  syncSettingsCheckbox.checked = Boolean(settings.syncSettingsEnabled);
  autoSleepMinutesSelect.value = String(normalizeAutoSleepMinutes(settings.autoSleepMinutes));
  autoSleepProtectCheckbox.checked = settings.autoSleepProtectActiveGroup !== false;
  autoSleepOnCollapseCheckbox.checked = Boolean(settings.autoSleepOnCollapse);
  const excludes = settings.autoSleepExcludeDomains !== undefined
    ? normalizeExcludeDomainsList(settings.autoSleepExcludeDomains)
    : DEFAULT_AUTO_SLEEP_EXCLUDE_DOMAINS;
  autoSleepExcludeInput.value = excludes.join(", ");
  restoreWorkspacesSleepingCheckbox.checked = Boolean(settings.restoreWorkspacesSleeping);
  autoSnapshotEnabledCheckbox.checked = Boolean(settings.autoSnapshotEnabled);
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

async function runRuleTest() {
  const rawUrl = testUrlInput.value.trim();
  const title = testTitleInput.value.trim();
  if (!rawUrl) {
    ruleTestResult.textContent = "Enter a URL above to preview rule resolution.";
    return;
  }
  const url = /^https?:\/\//i.test(rawUrl) || /^[a-z]+:/i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  const settings = await readSettings();
  const explanation = explainGroupTarget({ url, title }, settings);
  ruleTestResult.replaceChildren();

  if (!explanation.target) {
    const pill = document.createElement("span");
    pill.className = "test-pill";
    pill.textContent = explanation.matchedBy === "excluded" ? "Excluded" : "Not grouped";
    const detail = document.createElement("span");
    detail.textContent = explanation.detail;
    ruleTestResult.append(pill, detail);
    return;
  }

  const pill = document.createElement("span");
  pill.className = "test-pill";
  const swatch = document.createElement("span");
  swatch.className = `color-swatch swatch-${explanation.target.color}`;
  swatch.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.textContent = formatGroupTitle(explanation.target.key, {
    titleStyle: settings.titleStyle,
    isCustom: explanation.target.isCustom,
    tabCount: 3,
    showTabCount: Boolean(settings.showTabCount)
  });
  pill.append(swatch, label);

  const detail = document.createElement("span");
  const extras = [];
  if (explanation.target.sortMode) extras.push(`sort: ${SORT_MODE_LABELS[explanation.target.sortMode]}`);
  if (explanation.target.keepExpandedInFocusMode) extras.push("stays expanded in Focus Mode");
  detail.textContent = `${explanation.detail}${extras.length ? ` · ${extras.join(" · ")}` : ""}`;
  ruleTestResult.append(pill, detail);
}

async function render() {
  const settings = await readSettings();
  const ruleFilter = ruleFilterInput.value.trim().toLowerCase();
  const colorFilter = colorFilterInput.value.trim().toLowerCase();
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
    if (custom.sortMode && SORT_MODE_LABELS[custom.sortMode]) {
      const badge = document.createElement("span");
      badge.className = "rule-meta";
      badge.textContent = SORT_MODE_LABELS[custom.sortMode];
      textWrap.append(badge);
    }
    if (custom.keepExpandedInFocusMode) {
      const badge = document.createElement("span");
      badge.className = "rule-meta";
      badge.textContent = "Focus-pinned";
      textWrap.append(badge);
    }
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
      document.querySelector("#custom-group-sort").value = SORT_MODES.includes(custom.sortMode) ? custom.sortMode : "";
      document.querySelector("#custom-group-keep-expanded").checked = Boolean(custom.keepExpandedInFocusMode);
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
    if (ruleFilter && !rule.domain.toLowerCase().includes(ruleFilter) && !rule.action.includes(ruleFilter)) continue;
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
    if (colorFilter && !domain.toLowerCase().includes(colorFilter) && !color.toLowerCase().includes(colorFilter)) continue;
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

  snapshotList.replaceChildren();
  for (const snap of settings.autoSnapshots ?? []) {
    const row = document.createElement("li");
    const desc = document.createElement("span");
    const stamp = new Date(snap.savedAt).toLocaleString();
    desc.textContent = `${stamp} — ${snap.windowCount} window${snap.windowCount === 1 ? "" : "s"}, ${snap.tabCount} tab${snap.tabCount === 1 ? "" : "s"}`;
    const actions = document.createElement("span");
    actions.className = "item-actions";
    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.textContent = "Restore";
    restoreBtn.addEventListener("click", async () => {
      try {
        const result = await chrome.runtime.sendMessage({ type: "restore-auto-snapshot", snapshotId: snap.id });
        if (result?.error) throw new Error(result.error);
        statusMessage.textContent = `Restored snapshot (${result.windows} window${result.windows === 1 ? "" : "s"}, ${result.tabs} tabs, sleeping).`;
      } catch (error) {
        statusMessage.textContent = error instanceof Error ? error.message : "Could not restore snapshot.";
      }
    });
    actions.append(restoreBtn, addDeleteButton(`snapshot from ${stamp}`, async () => {
      await chrome.runtime.sendMessage({ type: "delete-auto-snapshot", snapshotId: snap.id });
      await render();
      statusMessage.textContent = "Deleted auto-snapshot.";
    }));
    row.append(desc, actions);
    snapshotList.append(row);
  }

  await runRuleTest();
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
    ? "Tabs navigating to another domain or path will automatically move to the matching group."
    : "Same-tab navigation will keep tabs in their current group.";
});

protectManualGroupsCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ protectManualGroups: protectManualGroupsCheckbox.checked });
  statusMessage.textContent = protectManualGroupsCheckbox.checked
    ? "Manually created tab groups will be left untouched when grouping."
    : "Manual Group tabs by domain may move tabs out of manually created groups.";
});

includePortCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ includePortForLocalhost: includePortCheckbox.checked });
  await runRuleTest();
  statusMessage.textContent = includePortCheckbox.checked
    ? "Localhost and IP tabs will group separately by port."
    : "Localhost and IP tabs will group by hostname regardless of port.";
});

combineSubdomainsCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ combineSubdomainsByDefault: combineSubdomainsCheckbox.checked });
  await runRuleTest();
  statusMessage.textContent = combineSubdomainsCheckbox.checked
    ? "Subdomains will combine by base domain by default on future grouping."
    : "Subdomains will group by full hostname unless a combine rule applies.";
});

autoColorCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ autoColorGroups: autoColorCheckbox.checked });
  await refreshGroups();
  await runRuleTest();
  statusMessage.textContent = autoColorCheckbox.checked
    ? "Automatic consistent group colors enabled and applied."
    : "Groups without a custom color will preserve manual colors or default to grey.";
});

titleStyleSelect.addEventListener("change", async () => {
  const titleStyle = normalizeTitleStyle(titleStyleSelect.value);
  await chrome.storage.local.set({ titleStyle });
  await refreshGroups();
  await runRuleTest();
  statusMessage.textContent = "Group title format saved and applied.";
});

badgeModeSelect.addEventListener("change", async () => {
  const badgeMode = normalizeBadgeMode(badgeModeSelect.value);
  await chrome.storage.local.set({ badgeMode });
  await chrome.runtime.sendMessage({ type: "refresh-badge" }).catch(() => {});
  statusMessage.textContent = badgeMode === "off"
    ? "Toolbar icon badge counter turned off."
    : `Toolbar icon badge set to show active window ${badgeMode}.`;
});

showTabCountCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ showTabCount: showTabCountCheckbox.checked });
  await refreshGroups();
  await runRuleTest();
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

autoSleepMinutesSelect.addEventListener("change", async () => {
  const autoSleepMinutes = normalizeAutoSleepMinutes(autoSleepMinutesSelect.value);
  await chrome.storage.local.set({ autoSleepMinutes });
  await chrome.runtime.sendMessage({ type: "refresh-alarms" }).catch(() => {});
  statusMessage.textContent = autoSleepMinutes
    ? `Auto-sleep enabled: inactive tabs will sleep after ${autoSleepMinutes} minutes.`
    : "Scheduled auto-sleep disabled.";
});

autoSleepProtectCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ autoSleepProtectActiveGroup: autoSleepProtectCheckbox.checked });
  statusMessage.textContent = autoSleepProtectCheckbox.checked
    ? "Tabs in your active group will be protected from auto-sleep."
    : "Inactive tabs in your active group may auto-sleep when idle.";
});

autoSleepOnCollapseCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ autoSleepOnCollapse: autoSleepOnCollapseCheckbox.checked });
  statusMessage.textContent = autoSleepOnCollapseCheckbox.checked
    ? "Collapsing a group will automatically sleep its eligible tabs."
    : "Collapsing a group will keep its tabs loaded.";
});

autoSleepExcludeInput.addEventListener("change", async () => {
  const autoSleepExcludeDomains = normalizeExcludeDomainsList(autoSleepExcludeInput.value);
  autoSleepExcludeInput.value = autoSleepExcludeDomains.join(", ");
  await chrome.storage.local.set({ autoSleepExcludeDomains });
  statusMessage.textContent = `Saved ${autoSleepExcludeDomains.length} never-sleep domain${autoSleepExcludeDomains.length === 1 ? "" : "s"}.`;
});

restoreWorkspacesSleepingCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ restoreWorkspacesSleeping: restoreWorkspacesSleepingCheckbox.checked });
  statusMessage.textContent = restoreWorkspacesSleepingCheckbox.checked
    ? "Workspaces will restore inactive tabs in sleeping state by default."
    : "Workspaces will load all tabs immediately on restore.";
});

autoSnapshotEnabledCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ autoSnapshotEnabled: autoSnapshotEnabledCheckbox.checked });
  await chrome.runtime.sendMessage({ type: "refresh-alarms" }).catch(() => {});
  statusMessage.textContent = autoSnapshotEnabledCheckbox.checked
    ? "Rolling auto-snapshots enabled (every 30 minutes, keeping last 5)."
    : "Rolling auto-snapshots disabled.";
});

document.querySelector("#capture-snapshot-now").addEventListener("click", async () => {
  try {
    const result = await chrome.runtime.sendMessage({ type: "capture-auto-snapshot" });
    if (result?.error) throw new Error(result.error);
    await render();
    statusMessage.textContent = result?.saved
      ? `Saved snapshot (${result.snapshot.windowCount} window${result.snapshot.windowCount === 1 ? "" : "s"}, ${result.snapshot.tabCount} tabs).`
      : result?.reason || "No restorable tabs open.";
  } catch (error) {
    statusMessage.textContent = error instanceof Error ? error.message : "Could not capture snapshot.";
  }
});

document.querySelector("#run-sleep-sweep-now").addEventListener("click", async () => {
  try {
    const result = await chrome.runtime.sendMessage({ type: "run-auto-sleep-now" });
    if (result?.error) throw new Error(result.error);
    statusMessage.textContent = result.slept
      ? `Auto-sleep sweep put ${result.slept} idle tab${result.slept === 1 ? "" : "s"} to sleep.`
      : "No idle tabs exceeded the auto-sleep threshold.";
  } catch (error) {
    statusMessage.textContent = error instanceof Error ? error.message : "Could not run auto-sleep sweep.";
  }
});

async function saveCustomGroup(name, patterns, color, sortMode = "", keepExpandedInFocusMode = false) {
  const cleanName = String(name ?? "").trim();
  const cleanPatterns = [...new Set(patterns.map((item) => normalizedPattern(item)).filter(Boolean))];
  if (!cleanName || !cleanPatterns.length) {
    statusMessage.textContent = "Enter a group name and at least one valid domain, URL, or title: pattern.";
    return;
  }
  const settings = await readSettings();
  const next = (settings.customGroups ?? []).filter((item) => item.name.toLowerCase() !== cleanName.toLowerCase());
  next.push({
    name: cleanName,
    color: GROUP_COLORS.includes(color) ? color : "",
    patterns: cleanPatterns,
    sortMode: SORT_MODES.includes(sortMode) ? sortMode : "",
    keepExpandedInFocusMode: Boolean(keepExpandedInFocusMode)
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
  const sortSelect = document.querySelector("#custom-group-sort");
  const keepExpanded = document.querySelector("#custom-group-keep-expanded");
  await saveCustomGroup(
    nameInput.value,
    patternsInput.value.split(/[\n,]+/),
    colorSelect.value,
    sortSelect.value,
    keepExpanded.checked
  );
  nameInput.value = "";
  patternsInput.value = "";
  sortSelect.value = "";
  keepExpanded.checked = false;
});

for (const button of document.querySelectorAll(".preset-btn")) {
  button.addEventListener("click", async () => {
    const preset = STARTER_PRESETS[button.dataset.preset];
    if (preset) {
      await saveCustomGroup(preset.name, preset.patterns, preset.color, preset.sortMode, preset.keepExpandedInFocusMode);
    }
  });
}

ruleFilterInput.addEventListener("input", () => render());
colorFilterInput.addEventListener("input", () => render());
testUrlInput.addEventListener("input", () => runRuleTest());
testTitleInput.addEventListener("input", () => runRuleTest());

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

syncSettingsCheckbox.addEventListener("change", async () => {
  await chrome.storage.local.set({ syncSettingsEnabled: syncSettingsCheckbox.checked });
  if (syncSettingsCheckbox.checked) {
    try {
      const result = await chrome.runtime.sendMessage({ type: "sync-push-now" });
      if (result?.error) throw new Error(result.error);
      statusMessage.textContent = `Chrome Sync enabled (${result.bytes ?? 0} bytes synced).`;
    } catch (error) {
      statusMessage.textContent = error instanceof Error ? error.message : "Could not sync settings.";
    }
  } else {
    statusMessage.textContent = "Chrome Sync disabled. Settings stay local only.";
  }
});

document.querySelector("#sync-push-now").addEventListener("click", async () => {
  try {
    await chrome.storage.local.set({ syncSettingsEnabled: true });
    syncSettingsCheckbox.checked = true;
    const result = await chrome.runtime.sendMessage({ type: "sync-push-now" });
    if (result?.error) throw new Error(result.error);
    statusMessage.textContent = `Pushed settings & rules to Chrome Sync (${result.bytes ?? 0} bytes).`;
  } catch (error) {
    statusMessage.textContent = error instanceof Error ? error.message : "Could not push to Chrome Sync.";
  }
});

document.querySelector("#sync-pull-now").addEventListener("click", async () => {
  try {
    const result = await chrome.runtime.sendMessage({ type: "sync-pull-now" });
    if (result?.error) throw new Error(result.error);
    if (result?.empty) {
      statusMessage.textContent = "No synced settings found in your Chrome profile yet.";
      return;
    }
    await loadNewTabSettings();
    await render();
    statusMessage.textContent = "Pulled settings & rules from Chrome Sync.";
  } catch (error) {
    statusMessage.textContent = error instanceof Error ? error.message : "Could not pull from Chrome Sync.";
  }
});

document.querySelector("#reset-settings").addEventListener("click", async () => {
  if (!window.confirm("Reset all settings, rules, custom groups, and colors back to defaults? Saved workspaces will be kept.")) return;
  try {
    const result = await chrome.runtime.sendMessage({ type: "reset-settings" });
    if (result?.error) throw new Error(result.error);
    await loadNewTabSettings();
    await render();
    statusMessage.textContent = "Settings reset to defaults (saved workspaces preserved).";
  } catch (error) {
    statusMessage.textContent = error instanceof Error ? error.message : "Could not reset settings.";
  }
});

loadNewTabSettings();
render();
