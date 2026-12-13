# Chrome Web Store Listing — Domain Tab Grouper

> Last Updated: 2026-12-13

## Store Listing

**Extension Name** [REQUIRED]
Domain Tab Grouper

**Short Description** [REQUIRED]
Auto-group tabs by domain or rules, manage groups in a Side Panel or Omnibox (tg), auto-sleep idle tabs, and save workspaces.

**Detailed Description** [REQUIRED]
Domain Tab Grouper automatically organizes your Chrome tabs into clean tab groups by domain or custom multi-domain, wildcard, path, port, and title rules — 100% locally in your browser with zero content scripts and zero external servers.

Key Features
Automatic and on-demand tab grouping with minimum-tab thresholds, SPA-aware live navigation re-grouping, manual-group protection, and a Pause/Snooze toggle.
Rule Engine v2 supporting exclusions, custom named groups with glob wildcards (github.com/*/pulls, docs.*.example.com), localhost ports (localhost:3000), title keywords (title:JIRA), per-group default sort orders, Focus-pinned groups, and an interactive URL Rule Tester in Settings.
Interactive Side Panel Dashboard (Alt+Shift+S) with instant fuzzy search across all open windows, filter chips (This window, Audible, Sleeping, Duplicates, Ungrouped), inline group actions, and cross-window domain consolidation.
Omnibox Quick Switcher & Command Bar: type "tg" + Space in Chrome's address bar to jump to any tab or group, restore a saved workspace, or run commands like group, sleep, collapse, ungroup, consolidate, and undo.
Scheduled Auto-Sleep Memory Saver and Auto-Sleep on Group Collapse powered by Chrome's native tab discard API, with configurable never-sleep domains and protection for active, pinned, and audible tabs.
Smart deferred tab sorting (9 sort modes, never moves tabs while your cursor is inside a group), Accordion Focus Mode, live tab count badges, and an 8-step per-window Undo stack.
Saved Workspaces with lazy sleeping restore, Markdown link export, inline tab preview, rolling 30-minute auto-snapshots for crash recovery, JSON backup/restore, and optional Chrome Sync for lightweight settings and rules.

How to Use
1. Click the toolbar icon to open the 3-tab popup (Actions, Duplicates, Workspaces), toggle quick rules for the active tab, or pause auto-grouping.
2. Press Alt+Shift+G to group tabs in the current window, Alt+Shift+C to collapse/expand groups, Alt+Shift+U to ungroup, or Alt+Shift+S to open the persistent Side Panel Dashboard.
3. Type "tg " in the address bar to jump to open tabs/groups or run quick commands.
4. Open Settings to build custom groups, test URLs with the Rule Tester, configure Auto-Sleep and rolling snapshots, or export/import JSON backups.

Privacy First
Runs 100% locally in your browser. Zero accounts, zero analytics, zero third-party network calls, zero content scripts, and zero host_permissions.

Support & Source
GitHub: https://github.com/micos7/chrome-domain-tab-grouper

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Automatically organize and manage Chrome browser tabs and tab groups locally by domain and user-defined rules.

**Primary Language** [REQUIRED]
English

**Official URL / Homepage URL / Support URL**
- **Official URL**: Leave set to **None** (requires Google Search Console domain verification, which cannot be done for `github.com`; optional unless you host a verified custom domain or GitHub Pages site at `https://micos7.github.io/chrome-domain-tab-grouper/`).
- **Homepage URL**: `https://github.com/micos7/chrome-domain-tab-grouper`
- **Support URL**: `https://github.com/micos7/chrome-domain-tab-grouper/issues`

---

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 PNG (24-bit RGB) | ✅ Ready | `store-assets/screenshot-1-sidepanel.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 PNG (24-bit RGB) | ✅ Ready | `store-assets/screenshot-2-popup.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 PNG (24-bit RGB) | ✅ Ready | `store-assets/screenshot-3-rules.png` |
| Screenshot 4 | 1280×800 PNG (24-bit RGB) | ✅ Ready | `store-assets/screenshot-4-memory-workspaces.png` |
| Small Promo Tile [RECOMMENDED] | 440×280 PNG (24-bit RGB) | ✅ Ready | `store-assets/promo-small-440x280.png` |

### Screenshot Notes
- Screenshot 1: Chrome window showing color-coded tab groups alongside the open Side Panel Dashboard filtering tabs.
- Screenshot 2: Compact 3-tab popup showing active-tab quick rules, Pause toggle, and Actions view.
- Screenshot 3: Options page showing Custom Named Groups and the live Interactive Rule Tester matching a URL.
- Screenshot 4: Workspaces tab & Auto-Sleep Memory Saver settings.

---

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `tabs` | permissions | Reads tab URLs, titles, pinned/audible/discarded state, and window indices to match domain/path/title grouping rules, sort tabs within groups, search open tabs in the Side Panel and Omnibox, detect duplicate URLs, discard (sleep) inactive tabs to save RAM, and save/restore workspaces. |
| `tabGroups` | permissions | Creates, updates, moves, renames, colors, collapses, expands, and restores Chrome tab groups based on domain rules, Accordion Focus Mode, Undo actions, and workspaces. |
| `contextMenus` | permissions | Adds right-click tab/page actions to group tabs by domain, sort a group, set a domain color, add exclude/combine rules, sleep/ungroup/save/deduplicate a group, and open the Side Panel Dashboard. |
| `storage` | permissions | Persists user settings, domain rules, custom groups, colors, ordering metadata, saved workspaces, and rolling auto-snapshots locally in `chrome.storage.local` (with temporary undo/restore session state in `chrome.storage.session`, and opt-in settings/rules sync in `chrome.storage.sync`). |
| `alarms` | permissions | Runs user-configured periodic timers for scheduled Auto-Sleep of idle tabs, rolling 30-minute auto-snapshots, and timed Pause/Snooze auto-grouping resume across Manifest V3 service worker restarts. |
| `sidePanel` | permissions | Displays the persistent Tab & Group Dashboard side panel when opened by the user via the popup button, keyboard shortcut (`Alt+Shift+S`), or context menu. |

*(No `host_permissions` and no `content_scripts` are requested.)*

---

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

All tab URLs, titles, rules, and saved workspaces are processed and stored strictly inside the user's own Chrome browser profile (`chrome.storage.local` and `chrome.storage.session`). Nothing is ever transmitted to developer servers or third parties.

**Chrome Sync disclosure:** The extension includes an opt-in setting (off by default) to sync lightweight preferences, domain rules, custom groups, and colors via `chrome.storage.sync` (Google's built-in Chrome profile sync). Tab URLs, browsing history, saved workspaces, and auto-snapshots are never synced.

**Privacy Policy URL:** `https://github.com/micos7/chrome-domain-tab-grouper/blob/main/PRIVACY.md` *(push `PRIVACY.md` to GitHub before submitting so the URL returns HTTP 200)*

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

---

## Distribution

**Visibility**: Public
**Regions**: All regions
**Pricing**: Free

---

## Packaging Checklist (Before Upload)

Exclude development and metadata files when building the Chrome Web Store ZIP:
```bash
zip -r domain-tab-grouper-3.0.1.zip \
  manifest.json common.js service-worker.js \
  popup.html popup.css popup.js \
  options.html options.css options.js \
  sidepanel.html sidepanel.css sidepanel.js \
  icons/
```
Verify the ZIP does NOT include `.git/`, `tests/`, `store-assets/`, `README.md`, `CHROMEWEBSTORE.md`, `PRIVACY.md`, or `.gitignore`.

---

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 3.0.1 | 2026-12-13 | Fix duplicate tab groups when moving tabs or groups back from another window by merging duplicate groups on `chrome.tabs.onAttached`, serializing per-window grouping operations, and preferring pre-existing destination groups. | Ready |
| 3.0.0 | 2026-11-30 | Side Panel Dashboard, Omnibox (`tg `), Rule Engine v2 (globs/ports/title + Rule Tester), scheduled Auto-Sleep & sleep-on-collapse, lazy workspace restore & Markdown export, rolling auto-snapshots, 8-step Undo stack, tabbed popup with quick rules & Pause toggle, expanded context menus, opt-in Chrome Sync, manual group/color protection, SPA live regrouping, and service-worker test suite. | Submitted |
| 2.0.0 | 2026-11-28 | Custom groups, base-domain combining, Focus Mode, duplicate review, manual sleep, single-step Undo, workspaces, JSON backup/restore. | Draft |
