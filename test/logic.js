/**
 * Logic test for the Host half against a throwaway profile copy. No real
 * profile file is touched: the fake plugin manager only records calls.
 *
 * Runs on plain node, with or without a DSH installation:
 *   node test/logic.js
 * Set DSH_PROFILE_DIR to start from a copy of that profile's manifest.
 */
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { apply } from '../index.js'

/*
 * The suite runs on a bare machine as well as on a developer's: DSH_PROFILE_DIR
 * is optional. When it is set the fixture starts from a copy of that profile's
 * manifest, which keeps the test honest about real bundle lists; without it the
 * fixture starts from an empty profile and only the synthetic packages exist.
 */
const realProfile = process.env.DSH_PROFILE_DIR || undefined
if (realProfile !== undefined && !fs.existsSync(path.join(realProfile, 'package.json'))) {
  console.error(`DSH_PROFILE_DIR does not look like a profile: ${realProfile}`)
  process.exit(2)
}

const fixtureRoot = path.join(import.meta.dirname, '..', '..', '_tmp', 'guard-fixture')
fs.rmSync(fixtureRoot, { recursive: true, force: true })
const profileDir = path.join(fixtureRoot, 'profile')
const installModules = path.join(fixtureRoot, 'install', 'node_modules')
const anchorDir = path.join(installModules, '@deepseek-ai', 'dsh')
fs.mkdirSync(profileDir, { recursive: true })
fs.mkdirSync(anchorDir, { recursive: true })

/* The runtime the guard runs on. */
fs.writeFileSync(path.join(anchorDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.2.2-rc.3' }))

/* A bundle shipped inside the installation, not in the profile. */
const shippedDir = path.join(installModules, '@deepseek-ai', 'dsh-base')
fs.mkdirSync(shippedDir, { recursive: true })
fs.writeFileSync(path.join(shippedDir, 'package.json'), JSON.stringify({
  name: '@deepseek-ai/dsh-base', version: '0.2.2-rc.3', engines: { dsh: '>=0.2.2-rc.3 <0.2.3' },
}))

/*
 * The desktop application wrapping this installation: an update feed and the
 * Electron `version` file next to it. `desktop()` must read these through a text
 * reader — reading the bytes as a Buffer used to throw and silently hide the feed.
 */
fs.mkdirSync(path.join(fixtureRoot, 'install', 'resources'), { recursive: true })
fs.writeFileSync(path.join(fixtureRoot, 'install', 'resources', 'app-update.yml'), [
  'provider: generic',
  'url: https://download.deepseek.com/dsh-desk/feeds/win-x64/',
  'channel: nightly',
  "updaterCacheDirName: '@deepseek-aidsh-desktop-updater'",
  '',
].join('\n'))
fs.writeFileSync(path.join(fixtureRoot, 'install', 'version'), '44.7.0\n')

/* A copy of the real profile selection when one is available, else a bare
 * profile with the same shape. */
const profileManifest = realProfile === undefined
  ? {
      name: 'guard-fixture',
      private: true,
      dependencies: {},
      // Desktops list the bundles shipped inside the installation, so the bare
      // profile does too: that is what makes the `install` origin reachable.
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
    }
  : JSON.parse(fs.readFileSync(path.join(realProfile, 'package.json'), 'utf8'))
profileManifest.dependencies['synthetic-loose'] = '^1.0.0'
profileManifest.dependencies['synthetic-strict'] = '^1.0.0'
profileManifest.dependencies['synthetic-quiet'] = '^1.0.0'
profileManifest.dsh.profile.bundles.push('synthetic-quiet')

/*
 * A scoped plugin the person installed themselves. It is written as a fixture
 * rather than read from the real profile: a drill may have left it quarantined,
 * and the test must not start depending on what this machine happens to have
 * switched off.
 */
const scopedPlugin = '@deepseek-ai/dsh-subagent-claude-code'
profileManifest.dependencies[scopedPlugin] ??= '0.2.2-rc.3'
if (!profileManifest.dsh.profile.bundles.includes(scopedPlugin)) {
  profileManifest.dsh.profile.bundles.push(scopedPlugin)
}
fs.writeFileSync(path.join(profileDir, 'package.json'), `${JSON.stringify(profileManifest, null, 2)}\n`)

if (realProfile !== undefined) {
  const copies = [
    ...Object.keys(profileManifest.dependencies),
    ...(profileManifest.dsh?.profile?.bundles ?? []),
  ]
  for (const name of new Set(copies)) {
    if (name.startsWith('synthetic-')) continue
    const from = path.join(realProfile, 'node_modules', name, 'package.json')
    if (!fs.existsSync(from)) continue
    const to = path.join(profileDir, 'node_modules', name, 'package.json')
    fs.mkdirSync(path.dirname(to), { recursive: true })
    fs.copyFileSync(from, to)
  }
}
function writeSynthetic(name, manifest) {
  const target = path.join(profileDir, 'node_modules', name, 'package.json')
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, JSON.stringify(manifest, null, 2))
}
writeSynthetic('synthetic-loose', { name: 'synthetic-loose', version: '1.0.0', engines: { dsh: '>=0.2.0' } })
writeSynthetic('synthetic-strict', { name: 'synthetic-strict', version: '1.0.0', engines: { dsh: '>=0.4.0' } })
writeSynthetic('synthetic-quiet', { name: 'synthetic-quiet', version: '1.0.0' })
writeSynthetic(scopedPlugin, {
  name: scopedPlugin,
  version: '0.2.2-rc.3',
  peerDependencies: { '@deepseek-ai/dsh-llm': '0.2.2-rc.3' },
})

/* A previous run on an older DSH left two bundles switched off. */
const statePath = path.join(profileDir, 'upgrade-guard.state.json')
const seeded = {
  schema: 1,
  lastRuntimeVersion: '0.2.1',
  preferredTarget: null,
  quarantine: [
    { name: 'synthetic-loose', version: '1.0.0', requirements: { 'engines.dsh': '>=0.2.0' }, target: '0.3.0', quarantinedFrom: '0.2.1', at: '2026-01-01T00:00:00.000Z' },
    { name: 'synthetic-strict', version: '1.0.0', requirements: { 'engines.dsh': '>=0.4.0' }, target: '0.3.0', quarantinedFrom: '0.2.1', at: '2026-01-01T00:00:00.000Z' },
  ],
  notices: [],
}
fs.writeFileSync(statePath, JSON.stringify(seeded, null, 2))

/* Fake host services. The manager really toggles the bundle list, the way
 * `setBundleEnabled` does in DSH — otherwise "selected" would never change. */
const calls = []
const manager = {
  async setBundleEnabled(name, enabled) {
    calls.push({ name, enabled })
    const file = path.join(profileDir, 'package.json')
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
    const bundles = manifest.dsh.profile.bundles.filter(item => item !== name)
    if (enabled) bundles.push(name)
    manifest.dsh.profile.bundles = bundles
    fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
  },
}
const routes = new Map()
const connection = {
  fetch: {
    register(route) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  },
}
const disposers = []
const ctx = {
  profileContext: { name: 'fixture', dir: profileDir, installAnchor: path.join(anchorDir, 'package.json') },
  logger: { warn: message => console.log('warn', message) },
  effect: (callback) => { disposers.push(callback()) },
  inject: (_names, callback) => callback({
    connection,
    pluginManager: manager,
    effect: (callback2) => { disposers.push(callback2()) },
  }),
  get: name => (name === 'pluginManager' ? manager : undefined),
}

function expect(label, condition) {
  if (!condition) {
    console.log(`FAIL ${label}`)
    process.exitCode = 1
  } else {
    console.log(`ok   ${label}`)
  }
}

async function dispatch(routePath, options) {
  const route = routes.get(routePath)
  if (route === undefined) throw new Error(`route not registered: ${routePath}`)
  return route.fetch(new Request(`http://127.0.0.1${routePath}`, options))
}

function postJson(routePath, body) {
  return dispatch(routePath, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

async function request(routePath, body) {
  const response = await (body === undefined
    ? dispatch(routePath, { method: 'GET' })
    : postJson(routePath, body))
  return response.json()
}

apply(ctx)

expect('all routes registered', routes.size === 6)
expect('every route declares a body mode', [...routes.values()].every(route => route.requestBody === 'buffered'))

/* The boot marker is the only proof that freshly installed code really loaded. */
const booted = JSON.parse(fs.readFileSync(statePath, 'utf8'))
expect('boot recorded a timestamp', typeof booted.lastBootAt === 'string' && booted.lastBootAt.length > 0)
expect('boot seeded the bundle set', Array.isArray(booted.knownBundles) && booted.knownBundles.includes('synthetic-strict'))
expect('boot leaves the previous runtime version for the post-update check',
  booted.lastRuntimeVersion === '0.2.1')

const state = await request('/api/upgrade-guard/state')
expect('runtime version read from install anchor', state.runtime.version === '0.2.2-rc.3')
expect('desktop feed resolved through the text reader',
  state.desktop.feedUrl === 'https://download.deepseek.com/dsh-desk/feeds/win-x64/nightly.yml')
expect('desktop app version read next to the feed', state.desktop.appVersion === '44.7.0')
expect('profile name comes from the context', state.profile.name === 'fixture')
expect('no report before the person presses 预检', state.evaluation === null)
expect('a plain snapshot read does not evaluate on its own',
  (await request('/api/upgrade-guard/state')).evaluation === null)
const guardVersion = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8')).version
expect('guard self-reported', state.guard.version === guardVersion)

const checked = await request('/api/upgrade-guard/check', { target: '0.3.0' })
const check = checked.evaluation
expect('预检 returns a report for the requested target', check?.target === '0.3.0')
const conflicts = check.results.filter(row => row.status === 'conflict')
const rowOf = name => check.results.find(row => row.name === name)
expect('0.3.0 conflicts found', conflicts.length >= 1)
expect('synthetic-strict conflicts', conflicts.some(row => row.name === 'synthetic-strict'))
expect('shipped bundle resolved from the installation',
  rowOf('@deepseek-ai/dsh-base')?.origin === 'install' && rowOf('@deepseek-ai/dsh-base')?.version === '0.2.2-rc.3')
expect('shipped bundle is protected', rowOf('@deepseek-ai/dsh-base')?.protected === true)
expect('shipped bundle is reported as shipped, not as a conflict',
  rowOf('@deepseek-ai/dsh-base')?.status === 'shipped' && rowOf('@deepseek-ai/dsh-base')?.judgedAgainst === '0.2.2-rc.3')
expect('summary counts shipped bundles separately', check.summary.shipped >= 1)
expect('undeclared plugin is listed as unknown, not as a conflict',
  rowOf('synthetic-quiet')?.status === 'unknown' && rowOf('synthetic-quiet')?.protected === false)
expect('undeclared plugin is surfaced as a to-do, never as actionable',
  check.summary.undeclared >= 1 && !conflicts.some(row => row.name === 'synthetic-quiet'))
expect('profile-installed scoped plugin is not protected',
  rowOf('@deepseek-ai/dsh-subagent-claude-code')?.origin === 'profile'
  && rowOf('@deepseek-ai/dsh-subagent-claude-code')?.protected === false)
expect('actionable counts only third-party selected conflicts',
  check.summary.actionable === conflicts.filter(row => row.selected && !row.protected).length)

const actionable = conflicts.filter(row => row.selected && !row.protected).map(row => row.name)
expect('user-installed scoped conflict is actionable', actionable.includes('@deepseek-ai/dsh-subagent-claude-code'))
const quarantined = await request('/api/upgrade-guard/quarantine', { target: '0.3.0', names: [...actionable, 'synthetic-loose', '@deepseek-ai/dsh-base'] })
const byName = Object.fromEntries(quarantined.applied.map(item => [item.name, item]))
expect('selected conflicts switched off', actionable.every(name => byName[name]?.ok === true))
expect('unselected package refused', byName['synthetic-loose']?.reason === 'not-selected')
expect('official package refused', byName['@deepseek-ai/dsh-base']?.reason === 'protected')
expect('manager received one call per quarantined bundle', calls.filter(call => call.enabled === false).length === actionable.length)
const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'))
expect('state file records the quarantined bundles', actionable.every(name => saved.quarantine.some(item => item.name === name)))
const afterQuarantine = await request('/api/upgrade-guard/state')
expect('the report follows the switch-off instead of going stale',
  afterQuarantine.evaluation?.target === '0.3.0'
  && afterQuarantine.evaluation.results.find(row => row.name === actionable[0])?.selected === false)

const restored = await request('/api/upgrade-guard/restore', { names: [actionable[0]] })
expect('restore switches the bundle back on', restored.applied[0]?.ok === true && calls.some(call => call.name === actionable[0] && call.enabled === true))

/* A request cannot be amplified into a reload storm. */
const duplicated = await request('/api/upgrade-guard/quarantine', { target: '0.3.0', names: ['synthetic-strict', 'synthetic-strict'] })
expect('duplicate names collapse to one action', duplicated.applied.length === 1)
const flooded = await request('/api/upgrade-guard/quarantine', {
  target: '0.3.0',
  names: Array.from({ length: 300 }, (_, index) => `ghost-${index}`),
})
expect('a request is capped at the name limit', flooded.applied.length === 200)

/* A second DSH window wrote a record while this one kept its own copy in memory. */
const externalRecord = {
  name: 'external-window-plugin', version: '1.0.0', requirements: {},
  target: '0.3.0', quarantinedFrom: '0.2.1', at: '2026-01-01T00:00:00.000Z',
}
const onDisk = JSON.parse(fs.readFileSync(statePath, 'utf8'))
onDisk.quarantine.push(externalRecord)
fs.writeFileSync(statePath, JSON.stringify(onDisk, null, 2))
await request('/api/upgrade-guard/quarantine', { target: '0.3.0', names: ['synthetic-strict'] })
const merged = JSON.parse(fs.readFileSync(statePath, 'utf8'))
expect('a record written by another window survives a mutation here',
  merged.quarantine.some(item => item.name === 'external-window-plugin'))

/* The seeded runtime change is reconciled once boot settled. */
await sleep(3000)
const afterBoot = JSON.parse(fs.readFileSync(statePath, 'utf8'))
expect('reconcile recorded the new runtime', afterBoot.lastRuntimeVersion === '0.2.2-rc.3')
expect('compatible seeded bundle restored', calls.some(call => call.name === 'synthetic-loose' && call.enabled === true))
expect('still-conflicting seeded bundle kept off', !calls.some(call => call.name === 'synthetic-strict' && call.enabled === true))
expect('quarantine now holds only the conflicting bundle',
  afterBoot.quarantine.some(item => item.name === 'synthetic-strict') && !afterBoot.quarantine.some(item => item.name === 'synthetic-loose'))
expect('update notice written', afterBoot.notices.some(notice => notice.message.includes('已自动恢复')))

/* A plugin installed while the guard is running must join the table on the next look. */
const lateName = 'late-plugin'
fs.mkdirSync(path.join(profileDir, 'node_modules', lateName), { recursive: true })
fs.writeFileSync(path.join(profileDir, 'node_modules', lateName, 'package.json'),
  JSON.stringify({ name: lateName, version: '1.0.0', engines: { dsh: '>=0.4.0' } }))
profileManifest.dependencies[lateName] = '^1.0.0'
profileManifest.dsh.profile.bundles.push(lateName)
fs.writeFileSync(path.join(profileDir, 'package.json'), `${JSON.stringify(profileManifest, null, 2)}\n`)

const later = (await request('/api/upgrade-guard/check', { target: '0.3.0' })).evaluation
const lateRow = later.results.find(row => row.name === lateName)
expect('a plugin installed later is picked up', lateRow !== undefined && lateRow.status === 'conflict')
expect('the new plugin is announced', Array.isArray(later.added) && later.added.includes(lateName))
const remembered = JSON.parse(fs.readFileSync(statePath, 'utf8'))
expect('the new plugin is remembered for the next boot', remembered.knownBundles.includes(lateName))
const refreshed = await request('/api/upgrade-guard/state')
expect('profile revision is reported so the page can spot a change', typeof refreshed.profile.revision === 'string')

/* --- HTTP error contract: 400 for caller mistakes, stable codes for the page --- */
const badJson = await postJson('/api/upgrade-guard/check', '{"target":')
expect('malformed JSON answers 400 with code bad-json',
  badJson.status === 400 && (await badJson.json()).code === 'bad-json')
const badTarget = await postJson('/api/upgrade-guard/check', { target: 'not-a-version' })
expect('invalid target answers 400 with code bad-target',
  badTarget.status === 400 && (await badTarget.json()).code === 'bad-target')
const badNames = await postJson('/api/upgrade-guard/quarantine', { target: '0.3.0', names: 'synthetic-strict' })
expect('non-array names answers 400 with code bad-request',
  badNames.status === 400 && (await badNames.json()).code === 'bad-request')
const badNameItem = await postJson('/api/upgrade-guard/quarantine', { target: '0.3.0', names: ['ok', 7] })
expect('a non-string name answers 400 with code bad-request',
  badNameItem.status === 400 && (await badNameItem.json()).code === 'bad-request')
const badTypeTarget = await postJson('/api/upgrade-guard/target', { target: 42 })
expect('a non-string target answers 400 with code bad-request',
  badTypeTarget.status === 400 && (await badTypeTarget.json()).code === 'bad-request')

/* Empty target means the running version, exactly as the hint on the box says. */
const emptyCheck = await request('/api/upgrade-guard/check', { target: '' })
expect('empty target checks the running version',
  emptyCheck.evaluation?.target === '0.2.2-rc.3' && emptyCheck.target.source === 'runtime')
expect('empty target clears the remembered manual target',
  JSON.parse(fs.readFileSync(statePath, 'utf8')).preferredTarget === null)

/* A state file that cannot be read is backed up, never silently discarded. */
fs.writeFileSync(statePath, '{not json')
await request('/api/upgrade-guard/restore', { names: ['ghost'] })
expect('corrupt state is backed up as .broken', fs.existsSync(`${statePath}.broken`))
expect('corrupt state reset carries a notice',
  JSON.parse(fs.readFileSync(statePath, 'utf8')).notices.some(notice => notice.message.includes('已另存为')))
fs.writeFileSync(statePath, JSON.stringify({ schema: 99 }))
await request('/api/upgrade-guard/restore', { names: ['ghost'] })
expect('unknown state schema is backed up and reset',
  JSON.parse(fs.readFileSync(statePath, 'utf8')).notices.some(notice => notice.message.includes('不一致')))
expect('the state after recovery is usable again',
  JSON.parse(fs.readFileSync(statePath, 'utf8')).schema === 1)

for (const dispose of disposers) dispose()
console.log(process.exitCode === 1 ? '\nFAILED' : '\nall checks passed')
