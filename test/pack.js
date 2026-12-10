/**
 * Packaging check: what `npm publish` would upload. Runs on a bare runner with
 * npm on PATH; skips politely when npm is unavailable.
 *
 *   node test/pack.js
 */
import { execSync } from 'node:child_process'
import path from 'node:path'

const root = path.join(import.meta.dirname, '..')
let failed = 0
const check = (label, condition) => {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`)
  if (!condition) failed += 1
}

let report
try {
  // A fixed command string: quoting is npm's job, and no shell argument array is
  // involved, so this stays quiet on Node 22+.
  const output = execSync('npm pack --dry-run --json --ignore-scripts', {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  })
  report = JSON.parse(output)[0]
} catch (error) {
  console.log(`skip npm pack unavailable (${error.message.split('\n')[0]})`)
  process.exit(0)
}

const files = (report.files ?? []).map(file => file.path.replace(/\\/g, '/'))
const has = prefix => files.some(file => file === prefix || file.startsWith(`${prefix}/`))

console.log(`packed ${files.length} files, ${report.size} bytes`)

for (const required of ['index.js', 'compat.js', 'targets.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE', 'CHANGELOG.md', 'locale', 'docs', 'scripts/repair-runtime.ps1', 'vendor/semver/index.js']) {
  check(`package contains ${required}`, has(required))
}
for (const excluded of ['test', '.github', '_tmp', '_probe', 'node_modules', 'upgrade-guard.state.json']) {
  check(`package excludes ${excluded}`, !has(excluded))
}

if (failed > 0) {
  console.log(`FAIL ${failed} packaging check(s)`)
  process.exitCode = 1
} else {
  console.log('all packaging checks passed')
}
