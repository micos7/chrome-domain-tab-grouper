# Privacy Policy for Domain Tab Grouper

**Last Updated:** 2026-12-02

Domain Tab Grouper is designed to organize and manage your Chrome tabs and tab groups locally inside your browser.

## 1. Data Collection & External Servers

Domain Tab Grouper does **not** collect, transmit, sell, or share any personal data, browsing history, or telemetry with the developer or any third party.

- No external developer servers
- No analytics, tracking pixels, or crash-reporting services
- No advertisements
- No content scripts and no `host_permissions`

## 2. How Data Is Stored

All extension data stays in your Chrome browser profile using Chrome's built-in storage APIs:

- **`chrome.storage.local`**: Stores your extension preferences, domain grouping/exclusion rules, custom named groups, domain colors, tab ordering metadata, saved workspaces, and optional rolling auto-snapshots locally on your device.
- **`chrome.storage.session`**: Stores temporary in-session undo history and restore locks (cleared automatically when the browser closes).
- **`chrome.storage.sync` (Optional, Off by Default)**: If you explicitly enable **Sync settings, rules & colors via Chrome profile** in Settings, lightweight configuration data (extension preferences, domain rules, custom groups, and domain colors) is synced across your devices through your own Google Chrome profile via Chrome Sync. Tab URLs, browsing history, saved workspaces, and rolling auto-snapshots are **never** synced to `chrome.storage.sync`.

## 3. Permissions Used

- **`tabs`**: Reads tab URLs, titles, and window/pinned/audible/discarded state locally to apply grouping rules, sort tabs, search in the Side Panel and Omnibox, detect duplicate tabs, sleep inactive tabs, and save/restore workspaces.
- **`tabGroups`**: Creates, updates, moves, renames, colors, collapses, and expands Chrome tab groups.
- **`contextMenus`**: Adds right-click actions for grouping, sorting, coloring, domain rules, group actions, and opening the Side Panel.
- **`storage`**: Persists your settings, rules, workspaces, and snapshots locally (and optional lightweight settings sync when enabled).
- **`alarms`**: Runs user-configured timers for Auto-Sleep, rolling auto-snapshots, and timed Pause/Snooze resume.
- **`sidePanel`**: Displays the Tab & Group Dashboard side panel when opened by you.

## 4. Data Retention & Deletion

You remain in full control of your data at all times:

- Reset extension settings at any time in **Settings → Backup, Chrome Sync & reset**.
- Delete individual saved workspaces or auto-snapshots in the Popup or Settings.
- Disable Chrome Sync for the extension at any time in Settings.
- Uninstalling Domain Tab Grouper removes all data stored by the extension from Chrome.

## 5. Changes to This Policy

If the extension's data practices change in a future release, this Privacy Policy will be updated with a new "Last Updated" date before that release is published.

## 6. Contact

For privacy questions or support, please open an issue at:
https://github.com/micos7/chrome-domain-tab-grouper/issues
