# Domain Tab Grouper

A Chrome extension for grouping and organizing web tabs by domain.

## Install in Chrome

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select this `chrome-domain-tab-grouper` folder.
3. Click the extension icon to group tabs, choose a sort order, save or restore workspaces, collapse or expand groups, or review duplicate URLs.

Use the popup button, the tab right-click menu, or the keyboard shortcut to group tabs manually. The extension never groups tabs automatically at browser startup. Open **Settings…** in the popup to choose how new tabs are handled. By default, a new tab from a grouped tab joins that group when its effective domain matches. For a different domain, choose whether to keep it nearby, reuse one domain group even if it is elsewhere, create a new nearby group, or leave it ungrouped. You can also group by destination domain regardless of the opener, restrict automatic grouping to grouped sources, or turn it off. These policies affect only new tabs; they do not collect existing ungrouped tabs.

Tabs that remain ungrouped can be placed below their opener (the default), at the top of the window, or left at Chrome’s default position. When the opener is in a group, “below the opener” means after the entire group. If there is no opener, below-opener placement falls back to the top. Grouped tabs follow their group instead. Settings explain whether a different-domain choice may move the tab away or create separate groups for the same domain.

New-tab grouping modes are:

- **Keep with opener** (default): match the opener’s group when domains match. Choose how to handle a different domain: reuse only an adjacent matching group or create one nearby; reuse a domain group anywhere in the window; always create a fresh nearby group; or leave the tab ungrouped.
- **Group by destination domain**: join a matching domain group anywhere in the window, or create one if none exists.
- **Manual only**: leave all new tabs ungrouped.

Automatic grouping can apply only when the source tab is grouped (default), or to tabs opened from any grouped or ungrouped source. “Keep nearby” can create multiple groups with the same domain title in different contexts. The explicit **Group all tabs with this domain** command can consolidate them later. Domain matching uses the configured combine and exclude rules; excluded and non-web pages remain ungrouped.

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
