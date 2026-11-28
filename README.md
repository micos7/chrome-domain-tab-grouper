# Domain Tab Grouper — Automatic Chrome Tab Grouper, Memory Saver & Workspace Manager

**Automatically group Chrome tabs by domain or custom rules, sort tab groups without tabs jumping under your cursor, clean up duplicate tabs, sleep inactive tabs to save RAM, and save or restore window workspaces — all 100% locally in your browser.**

Domain Tab Grouper is a fast, privacy-first Manifest V3 Chrome extension built for people who juggle dozens (or hundreds) of tabs. It organizes web tabs by hostname or custom multi-domain/path rules, supports smart Focus Mode auto-collapsing, offers one-click Undo, and exports full JSON backups—with zero accounts, zero analytics, and zero content scripts.

---

## Key Features

- **Automatic & On-Demand Tab Grouping** — Automatically groups new web tabs by destination domain (enabled by default), supports minimum-tab thresholds to prevent 1-tab clutter, optionally re-groups tabs on same-tab navigation, and always preserves pinned tabs.
- **Custom Named Groups & Domain Rules** — Combine subdomains (manually or automatically by base domain / eTLD+1), exclude domains and subdomains, or group multiple domains, wildcards (`*.google.com`), and URL path prefixes (`github.com/my-org/*`) under custom names and colors—with one-click starter presets.
- **Smart Sorting (Inside Groups & Across the Tab Strip)** — 9 in-group sort modes (global default + per-group overrides) with **deferred automatic sorting** that waits until you leave a group so tabs never move under your pointer, plus group-level strip ordering (A–Z, Z–A, largest, most recent) and ungrouped tab placement.
- **Accordion Focus Mode** — Automatically collapse inactive tab groups when switching tabs while keeping groups playing audio expanded.
- **Consistent Auto-Colors & Clean Group Titles** — Deterministically auto-color groups by domain (overridable per domain or custom group), format titles as full domain, short name, or capitalized, and optionally display live tab counts.
- **One-Click Memory Saver & Undo** — Discard (sleep) inactive tabs outside your active group using Chrome’s native memory-saving API without closing them, and undo accidental group/ungroup actions in one click.
- **Flexible Duplicate Tab Review** — Scan the current window or all open windows using exact URL matching, ignoring `#fragments`, or ignoring tracking parameters (`utm_*`, `fbclid`, `gclid`, etc.), with a review checklist before closing.
- **Saved Workspaces & JSON Backup** — Save, update, delete, and restore window layouts (in a new window or merged into the current window), plus full JSON export/import of settings, rules, colors, and workspaces.
- **Native Light & Dark Mode** — Follows your browser/OS color scheme automatically.
- **Privacy-First & Local-Only** — No external servers, no tracking, no `host_permissions`, and no content scripts.

---

## Installation

### Load Unpacked in Chrome (from Source)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/micos7/chrome-domain-tab-grouper.git
   ```
2. Open `chrome://extensions` in Chrome and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the `chrome-domain-tab-grouper` folder.
4. *(Optional)* Pin **Domain Tab Grouper** to your Chrome toolbar for one-click access.

---

## Quick Controls & Keyboard Shortcuts

| Action | Popup / Menu | Shortcut | Scope |
| --- | --- | --- | --- |
| **Group tabs by domain** | Popup → **Group tabs by domain** | `Alt+Shift+G` | Current window (skips pinned tabs, ungroups excluded tabs in managed groups, arranges strip) |
| **Collapse / Expand groups** | Popup → **Collapse all** / **Expand all** | `Alt+Shift+C` *(toggle)* | Current window |
| **Ungroup all tabs** | Popup → **Ungroup all** | `Alt+Shift+U` | Current window (skips pinned tabs) |
| **Sleep inactive tabs** | Popup → **Sleep inactive** | — | Current window (discards inactive, non-pinned, non-audible tabs outside active group) |
| **Undo last group/ungroup** | Popup → **Undo last group / ungroup** | — | Current window (restores previous groups, colors, collapse states & tab order) |
| **Group one domain** | Right-click a tab → **Group all tabs with this domain** | — | Current window (always runs even if below min-tab threshold) |
| **Sort a single group** | Right-click a tab → **Sort this group** | — | That tab group (remembered per group) |
| **Review duplicate tabs** | Popup → **Review duplicate tabs** | — | Current window or all windows |
| **Saved workspaces** | Popup → **Saved workspaces** | — | Current regular (non-incognito) window |
| **Settings** | Popup → **Settings…** | — | Global extension settings |

Customize any keyboard shortcut at `chrome://extensions/shortcuts`.  
*Note: Tab-strip right-click menus use Chrome 150+ native `"tab"` context and automatically fall back to page/action menus on older Chromium browsers.*

---

## Automatic Grouping, Thresholds & Live Navigation

Open **Settings…** from the popup to configure how tabs are grouped automatically:

- **New tab behavior** (3 modes):
  - **Automatically group new tabs by domain** *(default)* — Every new HTTP/HTTPS tab joins the group for its destination domain or custom rule once loaded, regardless of its opener. When a new tab arrives outside a matching group, existing tabs and duplicate groups for that domain are combined. If a link opens directly inside an already-matching group, other groups are left alone and a deferred sort is requested.
  - **Keep new tabs ungrouped** — Breaks new tabs out of their opener’s group and places them ungrouped after their opener (or after the opener’s group).
  - **Off (let Chrome handle new tabs)** — Does not group, ungroup, or move newly opened tabs.
- **Minimum tabs required to create a group** (`1`–`5`, default `1`): Avoid single-tab group clutter by requiring e.g. 2 or 3 matching tabs before creating a group.
- **Auto-ungroup below minimum**: Optionally dissolve extension-managed groups automatically when closing or moving tabs drops them below your minimum threshold.
- **Live re-grouping on same-tab navigation**: Optionally move tabs into their new destination group when navigating to a different domain in the same tab (debounced to ignore transient redirects; only touches ungrouped tabs and extension-managed groups so manually created groups stay untouched).
- **Pinned tabs & browser startup**: Pinned tabs are never grouped or unpinned, and the extension does not regroup or reshuffle tabs during browser startup restoration.

---

## Custom Named Groups, Domain Rules, Colors & Titles

### Rule Priority Order

When resolving a tab’s group, rules apply in strict priority order:

1. **Exclude domain** — Excludes the domain and all of its subdomains from grouping (always wins).
2. **Custom named groups** — Matches multiple domains, wildcards (`*.google.com`), or URL path prefixes (`github.com/my-org/*`) into one named group with its own color. Path-specific patterns outrank domain-only patterns. Includes one-click starter presets (**Google**, **Dev**, **Social**, **Shopping**).
3. **Combine subdomains** — Combines a domain and its subdomains under the parent domain (most specific matching combine rule wins).
4. **Base domain / hostname** — Uses the base domain (eTLD+1, e.g., `docs.bbc.co.uk` → `bbc.co.uk`) if **Combine subdomains by base domain automatically** is enabled, or the full hostname (ignoring a leading `www.`).

Use **Apply rules to open windows** in Settings anytime to regroup all open regular windows with your updated rules.

### Appearance & Group Titles

- **Consistent auto-coloring**: Optionally assign a deterministic color from Chrome’s palette to every group automatically; explicit per-domain colors and custom group colors always take priority.
- **Per-domain colors**: Pick any of Chrome’s 9 tab group colors (**Grey**, **Blue**, **Red**, **Yellow**, **Green**, **Pink**, **Purple**, **Cyan**, **Orange**). Color changes apply immediately across existing extension-managed groups in regular windows.
- **Group title format**: Choose **Full domain** (`github.com`), **Short name** (`github`), or **Capitalized** (`Github`). Custom named groups always keep their exact name.
- **Tab count badge**: Optionally append live tab counts to extension-managed group titles (e.g., `github (4)`).

---

## Sorting Tabs & Arranging the Tab Strip

### In-Group Sort Modes

| Sort Mode | Behavior |
| --- | --- |
| **Opened newest first** *(default)* | Most recently opened tabs first |
| **Opened oldest first** | Earliest opened tabs first |
| **Title A–Z** / **Title Z–A** | Case-insensitive, natural numeric alphabetical order by tab title |
| **URL A–Z** / **URL Z–A** | Case-insensitive, natural numeric alphabetical order by full URL |
| **Recently used first** / **Least recently used first** | Ordered by when each tab was last activated |
| **Manual (keep my order)** | Disables automatic sorting so you can drag tabs into any order |

- **Global default & per-group overrides**: The popup dropdown sets the default sort order and immediately re-sorts extension-managed groups without a custom order across regular windows. Right-click any tab and use **Sort this group** to remember a custom order for one group.
- **Deferred automatic sorting**: Automatic sorting triggers on title changes (`Title` modes), URL changes (`URL` modes), tab activation (`Recently used` modes), and new-tab auto-grouping. While your active tab is inside a group, automatic sorting is **deferred** so tabs never jump under your cursor—the group sorts as soon as you switch to a tab outside it. Manual actions sort immediately.
- **Restart persistence**: Per-group preferences reconnect via group ID (with title/color validation) and fall back to group title for browser-restored groups. Relative opening order and recently-used order are preserved across browser restarts by matching restored tabs to their last known URLs.

### Group Strip Ordering & Accordion Focus Mode

- **Group order on tab strip**: Arrange groups manually *(default)*, by **Group name A–Z / Z–A**, **Largest groups first**, or **Most recently active first**.
- **Ungrouped tabs position**: Keep ungrouped tabs in place *(default)*, place them **after groups**, or place them **before groups** (right after pinned tabs).
- **Accordion Focus Mode**: Optionally auto-collapse inactive groups whenever you switch tabs, with an option *(enabled by default)* to keep groups playing audio expanded.

---

## Duplicate Tab Review

Click **Review duplicate tabs** in the popup to find and safely close duplicate tabs:

- **Scope**: Scan the **Current window** *(default)* or **All windows**.
- **Match mode**:
  - **Exact URL** *(default)* — Compares full URLs including query strings and `#` fragments.
  - **Ignore #fragment** — Treats URLs that differ only by `#section` as duplicates.
  - **Ignore tracking params** — Strips `#` fragments and common tracking parameters (`utm_*`, `fbclid`, `gclid`, `msclkid`, `ref`, `si`, etc.) and normalizes query parameter order.
- **Safe defaults**: Leaves the active copy (preferring the current window) or newest opened copy unchecked while preselecting extras for review. Scans all tabs with a URL, including non-web pages.

---

## Saved Workspaces & JSON Backup

### Saved Workspaces

- **Save**: Save the current regular (non-incognito) window under a unique name (up to 60 characters; requires at least one HTTP/HTTPS tab). Records HTTP/HTTPS tabs, order, pinned and active states, and group titles, colors, and collapsed states. Browser-internal and other non-web tabs are skipped.
- **Restore**: Click **New win** to restore the workspace in a new window (leaving the current window open) or **Merge** to open its tabs and groups into the current window. Restored groups are automatically set to **Manual (keep my order)** to preserve your saved tab order.
- **Update & Delete**: Replace an existing snapshot with the current window via **Update**, or remove it via **Delete**.

### JSON Backup & Restore

In **Settings… → Backup & restore (JSON)**, export all settings, domain rules, custom groups, colors, per-title sort preferences, and saved workspaces to a local `.json` file, and import it on another machine (with an option to merge imported workspaces with existing ones by name).

---

## Privacy & Permissions

Domain Tab Grouper runs **100% locally** in your browser. It does **not** collect personal data, run analytics, inject content scripts into webpages, or communicate with any external server. All settings and workspaces are stored locally via `chrome.storage.local` (with temporary in-session state such as undo snapshots and deferred sorts in `chrome.storage.session`) and are never synced or transmitted.

| Permission | Purpose |
| --- | --- |
| `tabs` | Read tab URLs, titles, and window/order state to match domains, sort tabs, detect duplicates, discard (sleep) inactive tabs, and save/restore workspaces. |
| `tabGroups` | Create, combine, move, rename, color, collapse, expand, and restore Chrome tab groups. |
| `contextMenus` | Add **Group all tabs with this domain** and **Sort this group** to the tab right-click menu. |
| `storage` | Persist settings, rules, custom groups, colors, ordering metadata, and saved workspaces locally in Chrome. |

---

## Development & Tests

No build step or npm dependencies required—pure Manifest V3 JavaScript, HTML, and CSS.

```bash
# Syntax check & run unit tests (Node 18+)
node --test tests/*.test.js
```

### Project Structure

```text
chrome-domain-tab-grouper/
├── manifest.json            # Manifest V3 config, icons, permissions & keyboard shortcuts
├── common.js                # Domain/eTLD+1 matching, custom rules, sorting, dedup & JSON backup logic
├── service-worker.js        # Auto-grouping, live nav, deferred sorting, Focus Mode, Undo, Sleep & workspaces
├── popup.html / .js / .css  # Toolbar popup (grouping, sort, sleep, undo, duplicate review, workspaces)
├── options.html / .js / .css# Settings page (new tabs, appearance, custom groups, rules, colors, JSON backup)
├── icons/                   # 16, 32, 48, and 128px PNG extension icons
└── tests/common.test.js     # Zero-dependency Node unit test suite
```
