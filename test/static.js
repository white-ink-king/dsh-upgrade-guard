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

if (failed > 0) {
  console.log(`FAIL ${failed} static check(s)`)
  process.exitCode = 1
} else {
  console.log('all static checks passed')
}
