/**
 * Repository-level checks that need no DSH installation, so CI can run them on a
 * bare runner. They guard the things that break silently at install time: an
 * export pointing at a missing file, a client bundle importing a Host package,
 * or a machine-local path leaking into a tracked file.
 *
 * Run with any Node 20+:
 *   node test/static.js
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const root = path.join(import.meta.dirname, '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const exists = (file) => fs.existsSync(path.join(root, file))
let failed = 0
const check = (label, condition) => {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`)
  if (!condition) failed += 1
}

const manifest = JSON.parse(read('package.json'))
check('name is set', typeof manifest.name === 'string' && manifest.name !== '')
check('version is semver', /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(manifest.version))
check('license is declared', typeof manifest.license === 'string' && manifest.license !== '')
check('engines.dsh restricts the runtime', typeof manifest.engines?.dsh === 'string')
check('bundle patch is declared', manifest.dsh?.bundle?.patch === './cordis.patch.yml')
check('client half is declared', manifest.dsh?.client?.platform === 'web')
check('LICENSE file exists', exists('LICENSE'))

for (const [key, target] of Object.entries(manifest.exports ?? {})) {
  if (target.includes('*')) continue
  check(`export ${key} -> ${target} exists`, exists(target.replace(/^\.\//, '')))
}

for (const entry of manifest.files ?? []) {
  if (entry.includes('*') || entry === 'docs' || entry === 'vendor') continue
  check(`files entry ${entry} exists`, exists(entry))
}
check('docs are shipped', exists('docs/DETAIL.zh.md') && exists('docs/DETAIL.md'))
check('vendor semver keeps its license', exists('vendor/semver/LICENSE'))

const patch = read('cordis.patch.yml')
check('patch inserts the upgrade-guard row', /- insert:/.test(patch) && /id: upgrade-guard/.test(patch))

for (const locale of ['locale/zh.json', 'locale/en.json']) {
  const parsed = JSON.parse(read(locale))
  check(`${locale} has meta.title`, typeof parsed.meta?.title === 'string' && parsed.meta.title !== '')
  check(`${locale} detail document exists`, typeof parsed.meta?.detail === 'string' && exists(parsed.meta.detail))
}

const hostSources = ['index.js', 'compat.js', 'targets.js']
for (const file of hostSources) {
  const text = read(file)
  check(`${file} imports no @deepseek-ai runtime package`, !/from\s+['"]@deepseek-ai\//.test(text))
  check(`${file} hardcodes no Windows path`, !/[A-Za-z]:\\\\/.test(text))
}

const client = read('client.js')
check('client registers through the module loader', /__ModuleLoader__\.load\(/.test(client))
check('client id matches the package name', new RegExp(`id:\\s*['"]${manifest.name.replace('/', '\\/')}['"]`).test(client))
check('client imports no DSH client package', !/require\(['"]@deepseek-ai\//.test(client) && !/from\s+['"]@deepseek-ai\//.test(client))
check('client hardcodes no Windows path', !/[A-Za-z]:\\\\/.test(client))

check('README documents installation', /## 安装/.test(read('README.md')))
check('CHANGELOG exists', exists('CHANGELOG.md'))

/* Outbound fetches must refuse HTTP redirects, or a redirect leaves the allow-list. */
const targetsText = read('targets.js')
check('outbound fetches refuse redirects', (targetsText.match(/redirect:\s*'error'/g) ?? []).length === 2)

/* CI supply chain: every action must be pinned to a commit SHA, never a moving tag. */
for (const workflow of ['.github/workflows/ci.yml', '.github/workflows/release.yml']) {
  if (!exists(workflow)) continue
  const uses = [...read(workflow).matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map(match => match[1])
  check(`${workflow} pins actions to commit SHAs`, uses.length > 0 && uses.every(spec => /@[0-9a-f]{40}$/.test(spec)))
}

/* Syntax check every script, so a CI runner needs no shell-specific loop. */
for (const file of ['index.js', 'compat.js', 'targets.js', 'client.js', 'test/static.js', 'test/pack.js',
  'test/logic.js', 'test/client.js', 'test/parity.js', 'test/smoke.js']) {
  let ok = true
  try {
    execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'ignore' })
  } catch {
    ok = false
  }
  check(`syntax ${file}`, ok)
}

if (failed > 0) {
  console.log(`FAIL ${failed} static check(s)`)
  process.exitCode = 1
} else {
  console.log('all static checks passed')
}
