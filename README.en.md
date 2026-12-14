# dsh-upgrade-guard

Version check for your DSH plugins, before an upgrade bites.

DeepSeek Harness refuses to load a plugin whose declared DSH range does not match
the running version, and a plugin that passes the check can still break a page
after an upgrade. This plugin reads the same rules the runtime uses, tells you
which of your installed plugins the **next** version will reject, and can switch
those off for you so the upgrade lands cleanly.

![Pre-flight verdicts for 13 plugins, one conflict, one-click quarantine](docs/images/preflight.png)

## What it does

- **Pre-flight.** Enter the version you are about to install (or read it from the
  desktop update feed) and every bundle your profile selects gets a verdict:
  compatible, conflict, unknown, shipped, exempted, not installed, malformed.
- **Quarantine.** Bundles that would be rejected are switched off through the
  plugin manager and recorded, so the next start does not crash or fall back to
  recovery mode.
- **Restore.** After the upgrade, bundles the new version accepts are switched
  back on automatically; the rest stay off with a note explaining why.
- **Never touches** bundles shipped inside the DSH installation, or itself.

## Install

From the plugin market, search for `dsh-upgrade-guard` (published on npm as 0.1.2).
From source, point the plugin manager at this directory (`install_bundle`); the
plugin is a bundle, not a patch.

Requirement: DSH `>=0.2.2-rc.3 <0.4.0`. The plugin declares no DSH peer
dependencies at runtime, so a future version bump does not leave it blocked.

## Use

1. Settings → Plugins → **兼容性 / Compatibility**.
2. Type the target version, or press **读取更新源** to read the desktop feed.
3. Press **预检**. Conflicts are listed first; the button in the card header
   switches them off. Plugins with no declared DSH range are counted as
   **未声明要求 (no requirement)** and never switched off automatically.
4. Upgrade DSH, reopen the page. Recorded bundles that the new version accepts
   are restored; the timeline shows what happened.

## How the verdict is computed

Same rules as `@deepseek-ai/dsh-app-boot`: `engines.dsh` wins when present,
otherwise every `@deepseek-ai/dsh*` peer range must be satisfied, prereleases are
compared, `workspace:^` peers count as the running version, an empty or invalid
range is a malformed manifest, and a plugin that declares nothing is reported as
unknown rather than assumed compatible. `test/parity.js` diffs this against the
installed runtime implementation, case by case.

Bundles resolved from the DSH installation directory are judged against the
**running** version and labelled "ships with DSH" — the upgrade replaces them, so
they are not your problem to fix.

## Layout

| Path | Role |
| --- | --- |
| `index.js` | Host half: state, routes, quarantine, post-update re-check |
| `compat.js` | Verdict rules, ported from app-boot |
| `targets.js` | Update feed discovery and version detection (host allow-list) |
| `client.js` | Plugins page tab (React, no build step) |
| `vendor/semver` | Bundled semver 7.8.6 (ISC), so a linked install resolves its dependency |
| `scripts/` | Ops helper: `repair-runtime.ps1` restores the desktop pnpm runtime link |
| `test/` | parity, logic, client, smoke, static, packaging checks |

## Tests

```powershell
.\test\run-tests.ps1     # all six tests; the four DSH-backed ones need a local install
node test/static.js      # any Node 20+
node test/pack.js        # what npm would publish
```

`run-tests.ps1` sets `DSH_NODE_EXECUTABLE` / `DSH_INSTALL_DIR` /
`DSH_PROFILE_DIR` when they are not already set, and runs `static.js` and
`pack.js` alongside `parity.js` / `logic.js` / `client.js` / `smoke.js`. Electron
on Windows is a GUI subsystem binary, so the runner redirects each test's output
to a file and fails on `FAIL` / `MISMATCH` lines instead of relying on exit codes.

## Troubleshooting

### After an update, plugin install and uninstall fail with `Cannot find module ...\pnpm.mjs`

The desktop build runs every install and uninstall through the pnpm that ships
next to it:

```
<install>\resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs
```

Some desktop updates leave `resources\runtime` empty while the real payload stays
in `%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime`. Every operation then
stops at

```
Error: Cannot find module '...\resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs'
code: 'MODULE_NOT_FOUND'
```

which surfaces as a failed-uninstall dialog, often after the bundle was already
dropped from `bundles` while its dependency and `node_modules` entry stayed.

Repair it with:

```powershell
.\scripts\repair-runtime.ps1
```

The script locates the install directory (`-InstallDir` → `DSH_INSTALL_DIR` →
the running process → default install paths) and the runtime (the first
`%USERPROFILE%\.dsh\dsh-runtimes\*` holding a pnpm), links them with a directory
junction, and verifies `pnpm.mjs` resolves. Manual equivalent:

```powershell
cmd /c mklink /J "<install>\resources\runtime\primary-runtime" "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime"
Test-Path "<install>\resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs"
```

Notes:

- The script only acts when the target is missing or an empty directory; a real
  directory with content makes it stop and say so. The runtime payload itself is
  never modified.
- No restart needed: pnpm is resolved per operation.
- It is not a one-off fix — an update can recreate `resources\runtime`. Run the
  script again the next time an install or uninstall fails this way.

## Constraints

- Only `pluginManager.setBundleEnabled` is used to switch bundles; profile files
  are never edited by hand.
- Shipped bundles and the guard itself are never switched off.
- Undeclared plugins are reported, not disabled.
- Outbound requests use an https host allow-list; internal mirrors can be added
  with `DSH_UPGRADE_GUARD_FEED_HOSTS`.
- State lives in `<profile>/upgrade-guard.state.json`, re-read before each write so
  two windows do not drop each other's records.

## Limitations

Version ranges are the only thing checked. A release that deletes an API without
changing any range, or a plugin that throws asynchronously in `apply`, cannot be
predicted here. "Read update feed" needs network access; type the version by hand
when it fails.

## License

MIT. Bundled semver 7.8.6 is ISC.
