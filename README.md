# Domain Tab Grouper

A Chrome extension for grouping and organizing web tabs by domain.

## Install in Chrome

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select this `chrome-domain-tab-grouper` folder.
3. Click the extension icon to group tabs, choose a sort order, save or restore workspaces, collapse or expand groups, or review duplicate URLs.

Use the popup button, the tab right-click menu, or the keyboard shortcut to group tabs manually. In **Settings…**, one option controls automatic grouping of new tabs. When enabled, every new web tab joins the group for its destination domain, regardless of its opener. If no matching group exists, one is created. Existing tabs and duplicate groups for that domain are combined when a new tab targets it. This does not regroup tabs at browser startup. Domain matching uses combine and exclude rules; excluded and non-web pages remain ungrouped below their opener when one is available.

## Sort modes

- **Manual (keep my order)**: drag tabs into any order. The extension leaves groups using this setting as you arranged them.
- **Opened newest first** (default) or **Opened oldest first**
- **Title A–Z** or **Title Z–A**
- **URL A–Z** or **URL Z–A**
- **Recently used first** or **Least recently used first**

The popup sets the default sort order for groups. To choose a different order for one group, right-click one of its tabs and use **Sort this group**. Choose **Manual (keep my order)** for that group, then drag its tabs into any order; the extension will not automatically reorder that group. Other sort choices are remembered for the group and used when the extension sorts it later. For browser-restored groups, Chrome may assign a new group ID, so the extension also uses the group title to reconnect its preference; groups with the same title can share that restored preference. Opening order is recorded when a tab is created and does not change when you activate a tab. The extension tracks tab creation and activation after installation; for tabs already open when tracking begins, it uses their current tab order as the initial estimate. Opening order is saved across browser restarts by matching restored tabs to their last known URLs. Tabs with identical URLs may be matched in a different order, and tabs that cannot be matched use their current tab order as an estimate. “Opened” sorting tracks relative order, not an exact date or time.

## Domain rules and colors

Open **Settings…** from the extension popup. Add a domain such as `example.com` to combine its subdomains under one group, or exclude it and all its subdomains from grouping. Exclusions take priority. Choose and save a color per group domain.

## Duplicate tabs and keyboard shortcut

Duplicate review compares full URLs, including query strings and fragments. Duplicate tabs are preselected for closing while the active copy (or newest copy if none is active) is left unchecked. Review the checklist before closing.

The suggested shortcut is **Alt+Shift+G**. You can change it at `chrome://extensions/shortcuts`.

## Saved workspaces

Use **Saved workspaces** in the popup to save the current regular window by name. A workspace records HTTP and HTTPS tabs, their order, pinned and active state, and group titles, colors, and collapsed state. Browser-internal pages and other unsupported tabs are skipped. Update a saved workspace to replace its snapshot, or delete it from the popup. Restoring opens a new window and leaves the current window open. Workspace snapshots are stored locally in the extension and are not synced between devices. Incognito windows cannot be saved.

Your settings persist across browser restarts, but the extension does not automatically group tabs on startup or reopen closed tabs. Browser-internal and other non-web pages are skipped.
