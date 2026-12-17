# Compatibility guard

Every DSH update re-checks whether the installed plugins accept the new version. The compatibility guard moves that check earlier: before you update you can see which plugins the new version would reject, switch the conflicting third-party ones off, and after the update the app re-checks them and restores the ones the new version accepts.

## How to use it

1. Open Settings → Plugins and switch to the "Compatibility" tab.
2. Put the version you are about to update to into "Target version", or press "Read update feed" to look for candidates in the desktop update feed.
3. Press "Pre-flight" and read the table (before that the table is empty: reading the feed only fills the target box, it never judges for you):
   - **Conflict**: the new version does not satisfy the plugin's declared DSH requirement; DSH will refuse to load it after the update.
   - **Unknown**: the plugin declares no DSH requirement, so compatibility cannot be proven — but it is never switched off automatically.
   - **Exempted**: the version is allowed through `compatibility.json`.
   - **Ships with DSH**: packages inside the DSH installation (`@deepseek-ai/dsh-base`, `dsh-web-app`, …). The update replaces the whole installation, so they move to the new version with it; they are judged against the running version and are never counted as conflicts.
   - **Compatible** / **Missing** / **Bad manifest**: accepted, package not on disk, manifest unreadable.
4. The "Switch off N conflicting plugins" button sits at the top right of the table and is always there. When there is nothing to switch off it is disabled, and a line underneath explains why (the conflicting packages ship with DSH, or that plugin is not enabled). Only third-party bundles are switched off; `@deepseek-ai/*` packages that live inside the DSH installation, and the guard itself, are skipped — a scoped plugin you installed yourself does not count as "shipped with DSH" and can be switched off.
5. After the update, open the tab again: the "Switched-off plugins" list shows what was restored automatically and what is still incompatible, with the reason. Each entry can also be restored by hand.

## Verdict rules

The verdict matches DSH's boot-time admission check:

- A manifest that declares `engines.dsh`: only that range is used, `peerDependencies` is ignored.
- Otherwise every `peerDependencies` range on `@deepseek-ai/dsh` and `@deepseek-ai/dsh-*` must be satisfied.
- Prereleases participate in the comparison (versions such as `0.2.2-rc.3` are matched with `includePrerelease` semantics).
- `workspace:^` / `workspace:~` / `workspace:*` are treated as the running version.
- Declaring neither is "unknown", not a conflict.
- Empty or invalid ranges, a non-object `engines`, or a non-string `engines.dsh` are reported as a bad manifest or a conflict, as at boot.
- Exact-version exemptions come from the profile's `compatibility.json` (`"name@version": ["0.2.2-rc.3"]`).
- Exception: packages inside the DSH installation are compared with the **running** version only, never with the target. They usually pin peers to the exact running version (e.g. `dsh-web-app` requires `@deepseek-ai/dsh-shell-env: 0.2.2-rc.3`), which would always "conflict" against a future version, even though the update replaces them wholesale.

## Safety boundaries

- Switching off goes through the plugin manager's own toggle (`setBundleEnabled`) — the same effect as turning the bundle off on the plugin page; profile files are never written by hand.
- Only "conflicting + selected + third-party" bundles are switched off. "Shipped with DSH" means the package resolves inside the DSH installation's `node_modules`, not that its name is scoped, so `@deepseek-ai/*` plugins you installed yourself stay closable. Shipped packages and the guard itself are never switched off automatically; they are only reported.
- Unknown-risk plugins are never switched off automatically: a plugin without a version declaration may still work, and turning it off would lose functionality.
- The switched-off record lives in `upgrade-guard.state.json` inside the profile directory and survives DSH updates.

## State file and request errors

- A state file that cannot be parsed, or whose `schema` differs from the current one, is backed up as `upgrade-guard.state.json.broken` and reset, with a notice in the page's recent log — no silent loss.
- An empty target box means the running version and clears the remembered manual target.
- API errors carry a stable `code`: `bad-json` for a non-JSON body, `bad-target` for an invalid version, `bad-request` for a wrong argument type, `manager-unavailable` when the service is not ready, `internal` otherwise; the page appends `[code]` to the message.
- Requests to the desktop update feed and the npm registry refuse HTTP redirects, so a redirect cannot take a request off the host allow-list.

## Automatic re-check

About 2.5 seconds after DSH starts, the guard compares the last recorded DSH version with the current one:

- Same version: nothing happens.
- Version changed: every switched-off plugin is re-evaluated. Ones the new version accepts (compatible or exempted) are switched back on; ones that still conflict, that no longer exist, or that the user re-enabled by hand are left alone and recorded.

## Undeclared plugins

A plugin that declares neither `engines.dsh` nor any DSH peer cannot be proven compatible — or incompatible — from versions alone:

- The verdict is "Unknown"; it is not a conflict and is never switched off automatically.
- The results header shows a yellow "No requirement N" chip and a line explaining the count, so an update warning from DSH points you at these first. Conflicting plugins that are not enabled get their own line saying they stay as they are.
- To settle it, ask the plugin author for an `engines.dsh` range, or switch the plugin off by hand before updating.

## Freshness

Every request re-reads the profile, so the table is never a cached verdict. So that a plugin installed elsewhere shows up without pressing Refresh:

- While the tab is on screen the snapshot is polled every 5 seconds; returning focus to the window or making the tab visible re-fetches immediately.
- A package the guard has not seen before is announced as "installed since the last check" and recorded.
- The results header shows when the snapshot was taken.

## Known limits

- Only version-declaration conflicts are covered. A plugin that calls a removed API at runtime, or that throws an async error inside `apply`, can still crash DSH; that needs the built-in recovery (`sanitizeProfile`) or manual handling.
- Polling, not push: a plugin installed from another tab, the market, or a CLI appears within five seconds.
- "Read update feed" needs network access to the desktop update address or the npm registry; outbound requests go through an https host allow-list (add internal mirrors with `DSH_UPGRADE_GUARD_FEED_HOSTS`). When it fails the error is shown and you can type the version by hand.
- Verdicts come from manifests and profiles on disk; no online registration check is done (without `cordis_inspect_*` tools the live Service/Slot graph cannot be queried).
