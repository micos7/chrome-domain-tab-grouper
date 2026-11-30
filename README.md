# Domain Tab Grouper — Automatic Chrome Tab Grouper, Side Panel Dashboard, Memory Saver & Workspace Manager

**Automatically group Chrome tabs by domain or custom glob/path/port/title rules, search and manage every window in a persistent Side Panel or Omnibox (`tg `), auto-sleep idle tabs to save RAM, review duplicates, and save or recover workspaces — all 100% locally in your browser.**

Domain Tab Grouper is a fast, privacy-first Manifest V3 Chrome extension built for people who juggle dozens (or hundreds) of tabs. Zero accounts, zero analytics, zero external servers, zero `host_permissions`, and zero content scripts.

---

## Key Features (v3.0)

- **Automatic & Safe Tab Grouping** — Automatically groups new web tabs by domain or rule, supports minimum-tab thresholds, **SPA-aware live navigation re-grouping** (works on GitHub, Linear, Jira, Notion, etc.), **protects manually created tab groups**, preserves manually chosen group colors, and includes a **Pause / Snooze** toggle (15m, 1h, or until resumed).
- **Rule Engine v2 & Interactive Rule Tester** — Exclude domains, combine subdomains (manually or automatically by eTLD+1), group `localhost`/IP tabs separately by port (`localhost:3000`), and build custom named groups using wildcards (`docs.*.example.com`, `github.com/*/pulls`), path prefixes (`github.com/my-org/*`), ports, and title keywords (`title:JIRA`) — with per-group sort orders, Focus-pinned overrides, and a live **Test a URL** inspector in Settings.
- **Persistent Side Panel Dashboard (`Alt+Shift+S`)** — Full vertical tab & group manager across all open windows with live fuzzy search (`/`), filter chips (`All`, `This window`, `Audible`, `Sleeping`, `Duplicates`, `Ungrouped`), inline group controls (collapse, sleep, save, ungroup, close), and cross-window domain consolidation / window merge.
- **Omnibox Quick Switcher & Command Bar (`tg `)** — Type `tg ` in Chrome's address bar to jump to any open tab or group, restore a saved workspace (`tg ws ...`), or run commands (`tg group`, `tg sleep`, `tg collapse`, `tg expand`, `tg ungroup`, `tg consolidate`, `tg undo`).
- **Scheduled Auto-Sleep & Sleep on Collapse** — Automatically discard idle tabs after 15m–4h via `chrome.alarms`, optionally sleep tabs immediately when collapsing a group, and protect active tabs, active groups, pinned tabs, audible tabs, and custom never-sleep domains.
- **Smart Deferred Sorting & Accordion Focus Mode** — 9 in-group sort modes (global, per-custom-group, and per-group overrides) with deferred sorting so tabs never jump under your pointer, group strip ordering, ungrouped placement, and Focus Mode with audible and Focus-pinned exemptions.
- **8-Step Multi-Undo & Rolling Auto-Snapshots** — Undo up to 8 recent group/ungroup/consolidate/merge actions per window, plus optional rolling 30-minute auto-snapshots (keeps last 5) for instant crash recovery.
- **Workspaces v2, Duplicate Review, JSON Backup & Opt-In Chrome Sync** — Save full windows or single groups, restore in a new window, **restore sleeping (low-RAM)**, merge into the current window, inspect/open individual tabs, copy as **Markdown**, review duplicates (protecting pinned & active copies), export/import JSON backups, and optionally sync lightweight settings & rules via `chrome.storage.sync`.
- **Clean 3-Tab Popup & Expanded Context Menus** — Compact tabbed popup (`Actions`, `Duplicates`, `Workspaces`) with live window stats, 1-click active-tab quick rules (Group / Exclude / Combine / Color), optional toolbar badge counter, and rich right-click tab menus with badge confirmation flashes.

---

## Installation (Load Unpacked)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/micos7/chrome-domain-tab-grouper.git
   ```
2. Open `chrome://extensions` in Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select the `chrome-domain-tab-grouper` folder.
4. *(Optional)* Pin **Domain Tab Grouper** to your toolbar.

---

## Quick Controls, Shortcuts & Omnibox

| Action | Popup / Menu / Omnibox | Shortcut | Scope |
| --- | --- | --- | --- |
| **Group tabs by domain** | Popup → Actions / `tg group` | `Alt+Shift+G` | Current window |
| **Collapse / Expand groups** | Popup → Actions / `tg collapse` / `tg expand` | `Alt+Shift+C` *(toggle)* | Current window |
| **Ungroup all tabs** | Popup → Actions / `tg ungroup` | `Alt+Shift+U` | Current window |
| **Open Side Panel Dashboard** | Popup top-right `◫` / Right-click menu | `Alt+Shift+S` | Current window |
| **Sleep inactive tabs** | Popup → Actions / `tg sleep` | — | Current window (respects never-sleep domains) |
| **Undo last action (up to 8)** | Popup / Side Panel / `tg undo` | — | Current window |
| **Pull matching domains** | Popup → Pull matching / `tg consolidate` | — | Pulls matching tabs from other windows |
| **Quick domain rules** | Popup Active Tab Bar / Right-click tab menu | — | 1-click Exclude, Combine, Color, Group |
| **Group actions** | Right-click tab → Group actions / Side Panel | — | Sleep, Ungroup, Save as Workspace, Dedup group |

Customize shortcuts anytime at `chrome://extensions/shortcuts`.

---

## Rule Priority Order

When resolving a tab's group, rules apply in strict priority order:

1. **Exclude domain** — Excludes the domain and all of its subdomains (always wins).
2. **Custom named groups** — Matches domains, host/path wildcards (`docs.*.example.com`, `github.com/*/pulls`), path prefixes (`github.com/my-org/*`), ports (`localhost:3000`), and title keywords (`title:JIRA`). Path patterns outrank title patterns, which outrank plain domain patterns.
3. **Combine subdomains** — Combines a domain and its subdomains under the parent domain (most specific combine rule wins).
4. **Base domain / hostname** — Uses base domain (eTLD+1) if automatic subdomain combining is enabled, or hostname (with optional port separation for `localhost`/IPs).

Use **Settings → Interactive rule tester** to test any URL and tab title and inspect the exact winning rule.

---

## Privacy & Permissions

Domain Tab Grouper runs **100% locally** in your browser. It collects no personal data, runs no analytics, injects no content scripts, and requests no `host_permissions`.

| Permission | Purpose |
| --- | --- |
| `tabs` | Read tab URLs, titles, and window/order state to match rules, sort tabs, search in Side Panel/Omnibox, detect duplicates, sleep inactive tabs, and save/restore workspaces. |
| `tabGroups` | Create, combine, move, rename, color, collapse, expand, and restore Chrome tab groups. |
| `contextMenus` | Provide right-click actions for grouping, sorting, coloring, domain rules, group actions, and opening the Side Panel. |
| `storage` | Persist settings, rules, colors, metadata, workspaces, and rolling snapshots in `chrome.storage.local` (session undo/locks in `chrome.storage.session`, opt-in lightweight sync in `chrome.storage.sync`). |
| `alarms` | Drive scheduled Auto-Sleep sweeps, rolling 30-minute auto-snapshots, and timed Pause/Snooze resume reliably across MV3 service worker restarts. |
| `sidePanel` | Display the persistent Tab & Group Dashboard side panel when opened by the user. |

---

## Development & Tests

Zero build step and zero npm dependencies — pure Manifest V3 JavaScript, HTML, and CSS.

```bash
# Syntax check & run full unit + service-worker integration tests (Node 18+)
node --test tests/*.test.js
```

### Project Structure

```text
chrome-domain-tab-grouper/
├── manifest.json               # Manifest V3 config, permissions, shortcuts, side_panel, omnibox
├── common.js                   # Rule Engine v2, eTLD+1/glob/port/title matching, sorting, dedup, MD/JSON export
├── service-worker.js           # Grouping, SPA live nav, Auto-Sleep, snapshots, 8-step Undo, Omnibox, sync
├── popup.html / .js / .css     # Compact 3-tab popup (Actions, Duplicates, Workspaces, Quick Rules, Pause)
├── sidepanel.html / .js / .css # Persistent Side Panel Tab & Group Dashboard with fuzzy search & filters
├── options.html / .js / .css   # Sidebar-navigated Settings, Rule Tester, Auto-Sleep, Backup & Chrome Sync
├── icons/                      # 16, 32, 48, and 128px PNG extension icons
├── CHROMEWEBSTORE.md           # Chrome Web Store listing copy, permission justifications & packaging guide
└── tests/
    ├── common.test.js          # Pure logic unit tests
    └── service-worker.test.js  # Mocked Chrome API integration tests for core service worker flows
```
