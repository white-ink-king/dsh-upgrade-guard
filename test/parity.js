/**
 * Parity test: compare `verdictFor` (compat.js) with the real boot-time
 * admission check from the installed `@deepseek-ai/dsh-app-boot`.
 *
 * Run with the Electron binary as Node:
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & $env:DSH_NODE_EXECUTABLE test/parity.js
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { verdictFor } from '../compat.js'

const require = createRequire(import.meta.url)

const installDir = process.env.DSH_INSTALL_DIR
const profileDir = process.env.DSH_PROFILE_DIR
if (installDir === undefined || profileDir === undefined) {
  console.error('DSH_INSTALL_DIR and DSH_PROFILE_DIR must be set')
  process.exit(2)
}

const appBoot = require(path.join(installDir, '..', 'dsh-app-boot', 'lib', 'index.js'))

const TARGETS = ['0.2.2-rc.3', '0.2.2-rc.2', '0.2.1', '0.2.2', '0.3.0', '0.4.0-rc.1', '1.0.0']

/** What app-boot would decide, in the shape compat.js uses. */
function expected(manifest, target, exemptions) {
  try {
    const issue = appBoot.evaluatePluginCompatibility(manifest, exemptions, target)
    if (issue === undefined) return { status: 'compatible', requirements: {} }
    return { status: issue.exempted ? 'exempted' : 'conflict', requirements: issue.requirements }
  } catch (error) {
    return { status: 'invalid', requirements: {}, error: String(error?.message ?? error) }
  }
}

function normalize(requirements) {
  return Object.entries(requirements ?? {}).sort(([left], [right]) => left.localeCompare(right))
}

let failures = 0
let cases = 0

function check(label, manifest, target, exemptions, name) {
  cases += 1
  const want = expected(manifest, target, exemptions)
  const got = verdictFor(manifest, { target, exemptions, name: name ?? manifest?.name })
  // app-boot admits a plugin that declares no DSH requirement; the guard labels
  // that case "unknown" for the user, but it must stay admissible (never closed).
  const admissible = want.status === 'compatible'
  const statusMatches = admissible ? got.status === 'compatible' || got.status === 'unknown' : want.status === got.status
  // A malformed manifest is refused either way; the guard additionally keeps the
  // requirement list for its report, so only the status has to agree.
  const requirementsMatch = want.status === 'invalid' && got.status === 'invalid'
    ? true
    : JSON.stringify(normalize(want.requirements)) === JSON.stringify(normalize(got.requirements))
  if (!statusMatches || !requirementsMatch) {
    failures += 1
    console.log(`MISMATCH ${label} @ ${target}`)
    console.log(`  app-boot: ${JSON.stringify(want)}`)
    console.log(`  compat:   ${JSON.stringify({ status: got.status, requirements: got.requirements })}`)
  }
}

// 1. Every real dependency in this profile.
const profileManifest = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'))
const realNames = new Set([
  ...Object.keys(profileManifest.dependencies ?? {}),
  ...(profileManifest.dsh?.profile?.bundles ?? []),
])
for (const name of realNames) {
  const manifestPath = path.join(profileDir, 'node_modules', name, 'package.json')
  if (!fs.existsSync(manifestPath)) {
    console.log(`skip missing ${name}`)
    continue
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  for (const target of TARGETS) check(`${name}`, manifest, target, {}, name)
}

// 2. Synthetic manifests covering the rules that matter at boot.
const synthetic = {
  'engines-matched': { name: 'synthetic-a', version: '1.0.0', engines: { dsh: '>=0.2.2-rc.3 <0.3.0' } },
  'engines-unmatched': { name: 'synthetic-b', version: '1.0.0', engines: { dsh: '>=0.3.0' } },
  'engines-empty': { name: 'synthetic-c', version: '1.0.0', engines: { dsh: '' } },
  'engines-workspace': { name: 'synthetic-d', version: '1.0.0', engines: { dsh: 'workspace:*' } },
  'engines-non-string': { name: 'synthetic-e', version: '1.0.0', engines: { dsh: 42 } },
  'engines-not-object': { name: 'synthetic-f', version: '1.0.0', engines: [] },
  'engines-wins-over-peers': {
    name: 'synthetic-g', version: '1.0.0', engines: { dsh: '>=0.2.0' },
    peerDependencies: { '@deepseek-ai/dsh-host-webserver': '^9.0.0' },
  },
  'peer-matched': { name: 'synthetic-h', version: '1.0.0', peerDependencies: { '@deepseek-ai/dsh': '>=0.2.2-rc.3' } },
  'peer-unmatched': { name: 'synthetic-i', version: '1.0.0', peerDependencies: { '@deepseek-ai/dsh-agent': '^0.3.0' } },
  'peer-workspace': { name: 'synthetic-j', version: '1.0.0', peerDependencies: { '@deepseek-ai/dsh': 'workspace:^' } },
  'peer-empty-range': { name: 'synthetic-k', version: '1.0.0', peerDependencies: { '@deepseek-ai/dsh': '' } },
  'peer-unrelated': { name: 'synthetic-l', version: '1.0.0', peerDependencies: { react: '^99.0.0' } },
  'nothing-declared': { name: 'synthetic-m', version: '1.0.0' },
  'no-version-unmet': { name: 'synthetic-n', engines: { dsh: '>=9.0.0' } },
}
const exemptions = { 'synthetic-b@1.0.0': ['0.3.0'] }
for (const [label, manifest] of Object.entries(synthetic)) {
  for (const target of TARGETS) {
    check(label, manifest, target, exemptions, manifest.name)
    check(`${label} (no exemptions)`, manifest, target, {}, manifest.name)
  }
}

// 3. Exemption must not mask a satisfied plugin.
check('exempt-but-compatible', { name: 'synthetic-o', version: '1.0.0', engines: { dsh: '>=0.2.0' } }, '0.2.2-rc.3', { 'synthetic-o@1.0.0': ['0.2.2-rc.3'] }, 'synthetic-o')

console.log(`\n${cases - failures}/${cases} cases match app-boot`)
if (failures > 0) process.exit(1)
