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
  return chrome.storage.local.get(["domainRules", "domainColors", "newTabPolicy", "newTabScope", "differentDomainAction", "newTabPlacement"]);
}

const policySelect = document.querySelector("#new-tab-policy");
const scopeSelect = document.querySelector("#new-tab-scope");
const differentDomainSelect = document.querySelector("#different-domain-action");
const placementSelect = document.querySelector("#new-tab-placement");
const automaticOptions = document.querySelector("#automatic-options");
const differentDomainOptions = document.querySelector("#different-domain-options");
const groupingHint = document.querySelector("#grouping-hint");
const scopeHint = document.querySelector("#scope-hint");
const differentDomainHint = document.querySelector("#different-domain-hint");

function updateNewTabHints() {
  const policy = policySelect.value;
  const scope = scopeSelect.value;
  automaticOptions.hidden = policy === "manual";
  differentDomainOptions.hidden = policy !== "opener-domain";
  scopeSelect.disabled = policy === "manual";

  if (policy === "manual") {
    groupingHint.textContent = "New tabs stay out of groups. The placement choice below still controls where they open.";
  } else if (policy === "domain") {
    groupingHint.textContent = "Join an existing group for the destination domain, or create one. A matching group elsewhere in the window can move the new tab away from its opener.";
  } else {
    groupingHint.textContent = "When the new tab’s effective domain matches the grouped opener, it joins that group. Different domains follow the choice below. Domain combine and exclude rules are respected.";
  }

  if (scope === "grouped-opener") {
    scopeHint.textContent = "Automatic grouping runs only when the source tab is already in a group. Tabs opened from ungrouped sources remain ungrouped. Chrome must identify the source tab for this rule to apply.";
  } else if (policy === "opener-domain") {
    scopeHint.textContent = "This also applies to ungrouped source tabs. With no opener group to join, the new tab is grouped by its destination domain. Chrome must identify the source tab for this rule to apply.";
  } else {
    scopeHint.textContent = "This also groups new tabs opened from ungrouped source tabs. Chrome must identify the source tab for this rule to apply.";
  }

  const actionHints = {
    "nearby-domain-group": "Reuse a matching domain group only when it is directly beside the opener’s group; otherwise create one beside it. The same domain can have separate nearby groups for different contexts.",
    "domain-group": "Join a matching domain group anywhere in the window, or create one if none exists. This keeps one group per domain but can move the new tab away from its opener.",
    "separate-group": "Always create a fresh group beside the opener for a different domain, even if another matching group is nearby.",
    ungrouped: "Keep the different-domain tab out of groups and use the placement choice below."
  };
  differentDomainHint.textContent = actionHints[differentDomainSelect.value] ?? "";
}

async function loadNewTabSettings() {
  const settings = await readSettings();
  policySelect.value = NEW_TAB_POLICIES.includes(settings.newTabPolicy) ? settings.newTabPolicy : "opener-domain";
  scopeSelect.value = NEW_TAB_SCOPES.includes(settings.newTabScope) ? settings.newTabScope : "grouped-opener";
  differentDomainSelect.value = DIFFERENT_DOMAIN_ACTIONS.includes(settings.differentDomainAction) ? settings.differentDomainAction : "nearby-domain-group";
  placementSelect.value = NEW_TAB_PLACEMENTS.includes(settings.newTabPlacement) ? settings.newTabPlacement : "below-opener";
  updateNewTabHints();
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
    description.textContent = `${domain} — ${color}`;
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
  statusMessage.textContent = "Rule saved and applied.";
  await refreshGroups();
  await render();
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

policySelect.addEventListener("change", async () => {
  await chrome.storage.local.set({ newTabPolicy: policySelect.value });
  statusMessage.textContent = "New-tab grouping preference saved.";
  updateNewTabHints();
});

scopeSelect.addEventListener("change", async () => {
  await chrome.storage.local.set({ newTabScope: scopeSelect.value });
  statusMessage.textContent = "Automatic grouping scope saved.";
  updateNewTabHints();
});

differentDomainSelect.addEventListener("change", async () => {
  await chrome.storage.local.set({ differentDomainAction: differentDomainSelect.value });
  statusMessage.textContent = "Different-domain tab preference saved.";
  updateNewTabHints();
});

placementSelect.addEventListener("change", async () => {
  await chrome.storage.local.set({ newTabPlacement: placementSelect.value });
  statusMessage.textContent = "New-tab placement preference saved.";
});

loadNewTabSettings();
render();
