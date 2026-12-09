/**
 * Smoke test for the parts that do not need a live DSH context: module load,
 * desktop update config discovery, and the feed URL derived from it.
 *
 * Run with the Electron binary as Node:
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & $env:DSH_NODE_EXECUTABLE test/smoke.js
 */
import fs from 'node:fs'
import path from 'node:path'
import { findUpdateConfig, parseUpdateConfig, readDesktopFeed, parseFeedVersion, assertAllowedUrl } from '../targets.js'
import * as plugin from '../index.js'

const check = (label, condition) => {
  console.log(`${condition ? 'ok  ' : 'FAIL'} ${label}`)
  if (!condition) process.exitCode = 1
}
const rejects = (url) => {
  try { assertAllowedUrl(url); return false } catch { return true }
}

const installDir = process.env.DSH_INSTALL_DIR
if (installDir === undefined) {
  console.error('DSH_INSTALL_DIR must be set')
  process.exit(2)
}

/* The file the runtime would read for its own version. */
const anchor = path.join(installDir, 'package.json')
const anchorText = JSON.parse(fs.readFileSync(anchor, 'utf8'))
console.log('anchor version', anchorText.version)

/* Desktop update config, located from the anchor. */
const configPath = findUpdateConfig(anchor)
if (configPath === null) {
  console.log('no app-update.yml found (manual target only)')
} else {
  const config = parseUpdateConfig(fs.readFileSync(configPath, 'utf8'))
  console.log('config', configPath)
  console.log('provider', config.provider, 'channel', config.channel, 'url', config.url)
  const feed = readDesktopFeed(configPath, file => fs.readFileSync(file, 'utf8'))
  console.log('appVersion', feed.appVersion)
  console.log('feedUrl', feed.feedUrl)
}

/* Feed parsing tolerates a real or a synthetic document. */
console.log('parse latest.yml ->', parseFeedVersion('version: 0.2.3\nfiles:\n  - url: x\n'))
console.log('parse empty ->', parseFeedVersion(''))
console.log('parse bad ->', parseFeedVersion('version: "abc"'))

/* Manifest shape used by the Host half. */
const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8'))
console.log('plugin', manifest.name, manifest.version, 'engines', JSON.stringify(manifest.engines))
console.log('exports apply/inject', typeof plugin.apply, Array.isArray(plugin.inject))

/* Outbound requests stay on the allow-list, whatever a rewritten config says. */
check('https feed host accepted', !rejects('https://download.deepseek.com/dsh-desk/feeds/win-x64/nightly.yml'))
check('npm registry accepted', !rejects('https://registry.npmjs.org/@deepseek-ai%2Fdsh'))
check('plain http refused', rejects('http://download.deepseek.com/x.yml'))
check('unknown host refused', rejects('https://evil.example/x.yml'))
check('relative url refused', rejects('not-a-url'))

if (process.exitCode !== undefined && process.exitCode !== 0) console.log('smoke: some checks failed')
