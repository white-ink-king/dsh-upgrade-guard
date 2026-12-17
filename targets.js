/**
 * Locate the desktop application's update feed and offer candidate DSH versions.
 *
 * The desktop app ships its own Electron version (for example 44.7.0) while the
 * embedded DSH runtime has a semver of its own (for example 0.2.2-rc.3). The
 * feed is therefore only a hint: candidates it offers are labelled with their
 * source and the person always keeps the manual override.
 */
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { valid as validSemver } from './vendor/semver/index.js'

const DEFAULT_TIMEOUT_MS = 8000
const REGISTRY_PACKAGE = '@deepseek-ai/dsh'

/**
 * Hosts the guard is willing to contact. The desktop feed URL comes from a local
 * config file, so it is not user input — but it is also not trustworthy: a
 * rewritten `app-update.yml` would otherwise turn 「read update feed」 into an
 * arbitrary outbound request from the DSH process.
 */
const ALLOWED_HOSTS = new Set(['download.deepseek.com', 'registry.npmjs.org'])

/**
 * Allowed hosts, plus any mirror the operator opted into.
 * @returns the effective allow-list.
 */
function allowedHosts() {
  const extra = (process.env.DSH_UPGRADE_GUARD_FEED_HOSTS ?? '')
    .split(',')
    .map(entry => entry.trim().toLowerCase())
    .filter(entry => entry !== '')
  return extra.length === 0 ? ALLOWED_HOSTS : new Set([...ALLOWED_HOSTS, ...extra])
}

/**
 * Refuse a URL that would leave the allow-list.
 * @param url - absolute URL about to be fetched.
 * @returns the parsed URL.
 */
export function assertAllowedUrl(url) {
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`not an absolute URL: ${url}`)
  }
  if (parsed.protocol !== 'https:') throw new Error(`refusing a non-https request to ${parsed.host}`)
  if (!allowedHosts().has(parsed.hostname.toLowerCase())) {
    throw new Error(`refusing to contact ${parsed.hostname}: not in the allow-list (add it with DSH_UPGRADE_GUARD_FEED_HOSTS)`)
  }
  return parsed
}

/**
 * Walk up from the DSH package manifest to the desktop application's update config.
 * @param anchorPath - absolute path of the `@deepseek-ai/dsh` package.json.
 * @returns the `app-update.yml` path, or undefined when the runtime is not packaged in an app.
 */
export function findUpdateConfig(anchorPath) {
  let directory = dirname(anchorPath)
  for (let depth = 0; depth < 8; depth += 1) {
    const candidates = [join(directory, 'app-update.yml'), join(directory, 'resources', 'app-update.yml')]
    for (const candidate of candidates) {
      if (existsSync(candidate)) return candidate
    }
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  return undefined
}

/**
 * Read the flat scalar keys of an `app-update.yml`.
 * @param text - file contents.
 * @returns scalar values keyed by name.
 */
export function parseUpdateConfig(text) {
  const values = {}
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (match === null) continue
    const value = match[2].trim().replace(/^['"]|['"]$/g, '')
    if (value !== '') values[match[1]] = value
  }
  return values
}

/**
 * Read the desktop feed description and the packaged app version.
 * @param configPath - absolute path of `app-update.yml`.
 * @param readText - reader returning file text or throwing when absent.
 * @returns feed facts; fields stay undefined when unreadable.
 */
export function readDesktopFeed(configPath, readText) {
  const facts = { configPath }
  try {
    const config = parseUpdateConfig(readText(configPath))
    facts.url = config.url
    facts.channel = config.channel
    facts.provider = config.provider
  } catch {
    return facts
  }
  const installRoot = dirname(dirname(configPath))
  try {
    facts.appVersion = readText(join(installRoot, 'version')).trim()
  } catch {
    facts.appVersion = undefined
  }
  if (typeof facts.url === 'string' && facts.url !== '') {
    const base = facts.url.endsWith('/') ? facts.url : `${facts.url}/`
    facts.feedUrl = `${base}${facts.channel ?? 'latest'}.yml`
  }
  return facts
}

/**
 * Pull the top-level `version:` out of an electron-updater YAML document.
 * @param text - document text.
 * @returns the version string, or undefined.
 */
export function parseFeedVersion(text) {
  const match = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(text)
  if (match === null) return undefined
  return validSemver(match[1]) === null ? undefined : match[1]
}

/**
 * Fetch the desktop update feed.
 * @param feedUrl - absolute YAML URL.
 * @param timeoutMs - request budget.
 * @returns `{ version, releaseDate? }`.
 */
async function fetchFeed(feedUrl, timeoutMs) {
  assertAllowedUrl(feedUrl)
  const response = await fetch(feedUrl, {
    // A redirect could leave the allow-list; treat one as a failed request.
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: 'text/yaml,text/plain,*/*' },
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${feedUrl}`)
  const text = await response.text()
  const version = parseFeedVersion(text)
  if (version === undefined) throw new Error(`no version field in ${feedUrl}`)
  const releaseDate = /^releaseDate:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(text)
  return { version, releaseDate: releaseDate?.[1] }
}

/**
 * Fetch the published `@deepseek-ai/dsh` dist-tags.
 * @param timeoutMs - request budget.
 * @returns dist-tags keyed by tag name.
 */
async function fetchDistTags(timeoutMs) {
  const url = `https://registry.npmjs.org/${REGISTRY_PACKAGE.replace('/', '%2F')}`
  assertAllowedUrl(url)
  const response = await fetch(url, {
    // A redirect could leave the allow-list; treat one as a failed request.
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: 'application/json' },
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} from the npm registry`)
  const body = await response.json()
  const tags = body?.['dist-tags']
  if (typeof tags !== 'object' || tags === null) throw new Error('the npm registry answer carries no dist-tags')
  return tags
}

/**
 * Collect candidate target versions, newest signal first, ignoring failures.
 * @param options - desktop feed facts and an optional timeout override.
 * @returns `{ candidates, errors }`; candidates carry `{ version, source }`.
 */
export async function detectCandidates(options = {}) {
  const { feedUrl, timeoutMs = DEFAULT_TIMEOUT_MS } = options
  const candidates = []
  const errors = []
  const seen = new Set()
  const push = (version, source) => {
    if (typeof version !== 'string' || validSemver(version) === null || seen.has(version)) return
    seen.add(version)
    candidates.push({ version, source })
  }
  if (typeof feedUrl === 'string' && feedUrl !== '') {
    try {
      const feed = await fetchFeed(feedUrl, timeoutMs)
      push(feed.version, 'desktop-feed')
    } catch (error) {
      errors.push({ source: 'desktop-feed', message: error instanceof Error ? error.message : String(error) })
    }
  }
  try {
    const tags = await fetchDistTags(timeoutMs)
    for (const tag of ['latest', 'next', 'rc', 'beta', 'nightly']) {
      if (Object.hasOwn(tags, tag)) push(tags[tag], `registry:${tag}`)
    }
  } catch (error) {
    errors.push({ source: 'registry', message: error instanceof Error ? error.message : String(error) })
  }
  return { candidates, errors }
}
