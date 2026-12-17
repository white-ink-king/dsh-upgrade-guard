# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[semantic versioning](https://semver.org/).

## [Unreleased]

## [0.1.3] — 2026-12-17

### Fixed

- Leaving the target box empty now really checks the running version, as the
  hint under the box says: the page sent an empty string, which the server
  rejected as an invalid version. The server treats an absent or empty target
  as "clear the manual choice" and uses the running version.
- A state file that cannot be parsed or carries another schema is backed up as
  `upgrade-guard.state.json.broken` and reset, with a notice on the page,
  instead of silently starting empty.
- Malformed requests answer 400 with a stable code (`bad-json`, `bad-target`,
  `bad-request`) and unexpected failures answer 500 `internal`; the page shows
  the code next to the message.
- Update-feed and registry requests refuse HTTP redirects, so a redirect
  cannot leave the host allow-list.

### Changed

- CI runs the static, packaging, compatibility and rendering suites on both
  ubuntu and windows; `node --check` moved into `test/static.js` (no shell loop).
- Every GitHub Action is pinned to a full commit SHA.

## [0.1.2] — 2026-12-14

0.1.1 was staged on npm but never published (a staged version and a normal
publish share the same version index), so its changes ship in 0.1.2.

### Fixed

- The header chip that counts plugins without a DSH requirement read 「待处理 N」
  next to a 「关闭 N 个冲突插件」 button; when a conflict was also disabled the
  two numbers disagreed and looked like an error. The chip now says 「未声明要求 N」,
  and conflicting plugins that are not enabled get their own line saying they
  stay as they are.

### Added

- `scripts/repair-runtime.ps1` and a troubleshooting section in both READMEs.
  Some desktop updates leave `resources\runtime` empty, which makes every plugin
  install or uninstall fail with `Cannot find module ...pnpm.mjs`; the script
  links the install-side path to the real runtime under
  `%USERPROFILE%\.dsh\dsh-runtimes`.

### Changed

- `test/logic.js` runs on plain node without a DSH installation: `DSH_PROFILE_DIR`
  is optional and the fixture falls back to a bare profile, so the suite no longer
  depends on the machine it runs on. `test/client.js` already did. CI now runs both
  on every push, and `test/run-tests.ps1` only insists on a profile when one is
  explicitly named.

## [0.1.0] — 2026-12-07

First public release.

### Added

- Pre-flight verdicts for every bundle a DSH profile selects, judged with the
  same rules the runtime applies before importing a plugin: `engines.dsh` wins,
  otherwise every `@deepseek-ai/dsh*` peer range must match, prereleases are
  compared, and an undeclared plugin is reported as unknown instead of assumed
  compatible.
- Target version input with a "read update feed" helper that locates the desktop
  `app-update.yml`, derives the feed URL, and offers candidates from the feed and
  the npm dist-tags. Manual input always wins.
- Quarantine: conflicting third-party bundles are switched off through
  `pluginManager.setBundleEnabled`, recorded in `upgrade-guard.state.json`, and
  restored on demand. Bundles shipped inside the DSH installation and the guard
  itself are never switched off.
- Post-update re-check: about 2.5 s after boot the guard compares the recorded
  runtime version with the current one, restores quarantined bundles the new
  version accepts, and leaves the rest off with a notice.
- Plugins page tab with a result table, a "to review" count for plugins that
  declare no DSH requirement, a quarantine history, and a notice timeline.
- Live snapshot: the guard re-reads the profile on every request, the tab polls
  every five seconds while visible, and packages installed after the guard
  started are announced as new. The verdict table is not part of that snapshot:
  it appears only after someone presses 预检, and the card then names the target
  it was computed for.
- Built-in copy of semver 7.8.6 (ISC) so the plugin resolves its dependency even
  when it is installed from a linked local directory.
- Self-tests: parity against the installed `app-boot`, a fixture-driven logic
  test, a client registration test, a smoke test, and repository-level static
  checks.

### Security

- All routes are registered on the authenticated connection service; the guard
  never writes profile files itself.
- Mutating routes cap a request at 200 unique names.
- Outbound requests are limited to an https host allow-list
  (`download.deepseek.com`, `registry.npmjs.org`, plus anything listed in
  `DSH_UPGRADE_GUARD_FEED_HOSTS`).
- State is re-read before each mutation so two DSH windows cannot silently drop
  each other's quarantine records.
