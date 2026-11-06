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
  return chrome.storage.local.get(["domainRules", "domainColors", "autoGroupNewTabs", "newTabPolicy"]);
}

const autoGroupNewTabs = document.querySelector("#auto-group-new-tabs");

async function loadNewTabSettings() {
  const settings = await readSettings();
  autoGroupNewTabs.checked = typeof settings.autoGroupNewTabs === "boolean"
    ? settings.autoGroupNewTabs
    : settings.newTabPolicy !== "manual";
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

autoGroupNewTabs.addEventListener("change", async () => {
  await chrome.storage.local.set({ autoGroupNewTabs: autoGroupNewTabs.checked });
  statusMessage.textContent = autoGroupNewTabs.checked
    ? "New tabs will be grouped by destination domain."
    : "Automatic grouping is off for new tabs.";
});

loadNewTabSettings();
render();
