const ruleList = document.querySelector("#rule-list");
const colorList = document.querySelector("#color-list");
const statusMessage = document.querySelector("#status");

function cleanDomain(value) {
  const normalized = normalizedRuleDomain(value);
  if (!normalized || /[\/?#:@]/.test(normalized)) return "";
  try {
    return new URL(`https://${normalized}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

async function readSettings() {
  return chrome.storage.local.get([
    "domainRules",
    "domainColors",
    "newTabMode",
    "autoGroupNewTabs",
    "newTabPolicy",
    "minTabsPerGroup",
    "autoUngroupBelowMin",
    "regroupOnNavigation"
  ]);
}

const newTabModeSelect = document.querySelector("#new-tab-mode");
const minTabsSelect = document.querySelector("#min-tabs-per-group");
const autoUngroupCheckbox = document.querySelector("#auto-ungroup-below-min");
const regroupOnNavCheckbox = document.querySelector("#regroup-on-navigation");

async function loadNewTabSettings() {
  const settings = await readSettings();
  newTabModeSelect.value = normalizeNewTabMode(settings.newTabMode, settings.autoGroupNewTabs, settings.newTabPolicy);
  minTabsSelect.value = String(normalizeMinTabsPerGroup(settings.minTabsPerGroup));
  autoUngroupCheckbox.checked = Boolean(settings.autoUngroupBelowMin);
  regroupOnNavCheckbox.checked = Boolean(settings.regroupOnNavigation);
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
  if (!domain || !domain.includes(".")) {
    statusMessage.textContent = "Enter a valid domain such as example.com.";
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
  if (!domain || !domain.includes(".")) {
    statusMessage.textContent = "Enter a valid group domain such as example.com.";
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

loadNewTabSettings();
render();
