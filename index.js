/**
 * dsh-upgrade-guard — Host half.
 *
 * Answers two questions for the running profile:
 * 1. Would this profile's plugin bundles start on DSH version X? (pre-flight)
 * 2. Which bundles must be switched off so that a start on version X cannot
 *    crash the app, and did a finished update make any of them safe again?
 *
 * Quarantine only ever acts through the official plugin manager, so the profile
 * files keep being written by the code that owns them.
 */
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from './vendor/semver/index.js'
import {
  STATUS, describeVerdict, readExemptions, runtimeVersionOf, verdictFor,
} from './compat.js'
import { detectCandidates, findUpdateConfig, readDesktopFeed } from './targets.js'

export const inject = ['profileContext']

const ROUTE_PREFIX = '/api/upgrade-guard'
const STATE_FILE = 'upgrade-guard.state.json'
const COMPATIBILITY_FILE = 'compatibility.json'
const GUARD_PACKAGE = 'dsh-upgrade-guard'
const BOOT_DELAY_MS = 2500
const NOTICE_LIMIT = 30
const MAX_NAMES = 200
const STATE_SCHEMA = 1

const SELF_VERSION = (() => {
  try {
    const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('./package.json', import.meta.url)), 'utf8'))
    return typeof manifest.version === 'string' ? manifest.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

/**
 * Message of an unknown thrown value.
 * @param error - thrown value.
 * @returns a printable message.
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Build a JSON HTTP response.
 * @param body - serializable payload.
 * @param status - HTTP status.
 * @returns the response.
 */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/**
 * An error the page can act on: an HTTP status plus a stable code.
 * Codes: bad-json, bad-request, bad-target, manager-unavailable, internal.
 */
class GuardError extends Error {
  /**
   * @param status - HTTP status.
   * @param code - stable error code.
   * @param message - human-readable message.
   */
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

/**
 * Read a JSON object from a request. An empty body is an empty object; bad
 * syntax and non-object payloads are the caller's error, not a server fault.
 * @param request - incoming request.
 * @returns the parsed object.
 */
async function readJson(request) {
  let text
  try {
    text = await request.text()
  } catch {
    throw new GuardError(400, 'bad-request', 'request body could not be read')
  }
  if (text.trim() === '') return {}
  let body
  try {
    body = JSON.parse(text)
  } catch {
    throw new GuardError(400, 'bad-json', 'request body is not valid JSON')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new GuardError(400, 'bad-json', 'request body must be a JSON object')
  }
  return body
}

/** One persisted guard state. */
function emptyState() {
  return {
    schema: STATE_SCHEMA, lastRuntimeVersion: null, lastBootAt: null, preferredTarget: null,
    quarantine: [], notices: [], knownBundles: [], lastCheck: null,
  }
}

/**
 * Whether a persisted record can be served as a pre-flight result.
 * @param value - parsed `lastCheck`.
 * @returns true for a complete report.
 */
function isCheckReport(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && typeof value.target === 'string'
    && typeof value.at === 'string'
    && Array.isArray(value.results)
    && typeof value.summary === 'object' && value.summary !== null
}

/** The guard. */
class CompatGuard {
  /**
   * @param ctx - plugin context with `profileContext` injected.
   */
  constructor(ctx) {
    this.ctx = ctx
    this.profileContext = ctx.profileContext
    this.profileDir = this.profileContext.dir
    this.installModulesDir = this.resolveInstallModules()
    this.statePath = join(this.profileDir, STATE_FILE)
    this.recoveryNote = undefined
    this.state = this.loadState()
    this.runtimeVersion = this.readRuntimeVersion()
    this.queue = Promise.resolve()
    this.timer = undefined
    this.disposed = false
    this.flushRecoveryNote()
  }

  /**
   * Directory that holds the packages shipped inside the DSH installation.
   * The anchor is `<install>\node_modules\@deepseek-ai\dsh\package.json`, so the
   * package root is three levels up from the file.
   * @returns the installation's node_modules directory, or undefined.
   */
  resolveInstallModules() {
    try {
      return dirname(dirname(dirname(this.profileContext.installAnchor)))
    } catch {
      return undefined
    }
  }

  /**
   * Keep a copy of a state file that could not be used, so a reset never loses it.
   * @param text - raw file contents.
   */
  backupBrokenState(text) {
    try {
      writeFileSync(`${this.statePath}.broken`, text, 'utf8')
    } catch (error) {
      this.ctx.logger?.warn?.(`[upgrade-guard] could not back up the broken state: ${messageOf(error)}`)
    }
  }

  /** Turn a pending recovery note into a persisted notice. */
  flushRecoveryNote() {
    if (this.recoveryNote === undefined) return
    const note = this.recoveryNote
    this.recoveryNote = undefined
    this.notice('warn', note)
  }

  /**
   * Read the persisted state. A missing file starts empty; a file that cannot
   * be parsed or carries another schema is backed up and reset with a notice.
   */
  loadState() {
    let text
    try {
      text = readFileSync(this.statePath, 'utf8')
    } catch {
      return emptyState()
    }
    let parsed
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      this.backupBrokenState(text)
      this.recoveryNote = `状态文件不是有效的 JSON，已另存为 ${STATE_FILE}.broken 并重置（${messageOf(error)}）`
      return emptyState()
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      this.backupBrokenState(text)
      this.recoveryNote = `状态文件格式异常，已另存为 ${STATE_FILE}.broken 并重置`
      return emptyState()
    }
    if (parsed.schema !== STATE_SCHEMA) {
      this.backupBrokenState(text)
      this.recoveryNote = `状态文件版本 ${JSON.stringify(parsed.schema)} 与当前版本 ${STATE_SCHEMA} 不一致，已另存为 ${STATE_FILE}.broken 并重置`
      return emptyState()
    }
    const state = emptyState()
    state.lastRuntimeVersion = typeof parsed.lastRuntimeVersion === 'string' ? parsed.lastRuntimeVersion : null
    state.lastBootAt = typeof parsed.lastBootAt === 'string' ? parsed.lastBootAt : null
    state.preferredTarget = typeof parsed.preferredTarget === 'string' ? parsed.preferredTarget : null
    state.quarantine = Array.isArray(parsed.quarantine) ? parsed.quarantine.filter(item => typeof item?.name === 'string') : []
    state.notices = Array.isArray(parsed.notices) ? parsed.notices.slice(-NOTICE_LIMIT) : []
    state.knownBundles = Array.isArray(parsed.knownBundles) ? parsed.knownBundles.filter(item => typeof item === 'string') : []
    state.lastCheck = isCheckReport(parsed.lastCheck) ? parsed.lastCheck : null
    return state
  }

  /** Persist the state; a failed write never breaks a running action. */
  saveState() {
    try {
      const temporary = `${this.statePath}.tmp`
      writeFileSync(temporary, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8')
      renameSync(temporary, this.statePath)
    } catch (error) {
      this.ctx.logger?.warn?.(`[upgrade-guard] could not save ${this.statePath}: ${messageOf(error)}`)
    }
  }

  /**
   * Re-read the state file before a mutation. Two DSH windows share one profile,
   * and each keeps its own copy in memory; without this, the second window's
   * action would silently drop the first one's quarantine records.
   */
  reloadState() {
    this.state = this.loadState()
    this.flushRecoveryNote()
  }

  /** Read the running DSH version from the installation's own manifest. */
  readRuntimeVersion() {
    const anchor = this.profileContext.installAnchor
    const manifest = JSON.parse(readFileSync(anchor, 'utf8'))
    return runtimeVersionOf(manifest.version)
  }

  /** Add one notice and persist. */
  notice(level, message) {
    this.state.notices = [...this.state.notices, { at: new Date().toISOString(), level, message }].slice(-NOTICE_LIMIT)
    this.saveState()
  }

  /**
   * Run one mutation at a time, so concurrent clicks cannot interleave reloads.
   * @param action - work to run.
   * @returns the action's result.
   */
  serialize(action) {
    const run = this.queue.then(action, action)
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  /** Read the profile's bundle selection and dependencies. */
  readProfile() {
    const manifest = JSON.parse(readFileSync(join(this.profileDir, 'package.json'), 'utf8'))
    const selected = manifest?.dsh?.profile?.bundles
    const bundles = Array.isArray(selected) ? selected.filter(item => typeof item === 'string') : []
    const dependencies = typeof manifest?.dependencies === 'object' && manifest.dependencies !== null ? manifest.dependencies : {}
    return { bundles, dependencies }
  }

  /**
   * Where a package's manifest can live, most specific first: the profile's own
   * node_modules, then the packages shipped with the DSH installation.
   * @param name - package name.
   * @returns candidate locations.
   */
  manifestCandidates(name) {
    const segments = name.split('/')
    const candidates = [{ origin: 'profile', path: join(this.profileDir, 'node_modules', ...segments, 'package.json') }]
    if (this.installModulesDir !== undefined) {
      candidates.push({ origin: 'install', path: join(this.installModulesDir, ...segments, 'package.json') })
    }
    return candidates
  }

  /** Why a bundle may never be switched off by the guard, if it may not. */
  protectedReason(name, origin) {
    if (name === GUARD_PACKAGE) return 'this plugin'
    // Only packages that resolve inside the DSH installation are part of DSH itself.
    // A scoped name is not proof: users install @deepseek-ai/* plugins too.
    if (origin === 'install') return 'shipped with DSH'
    return undefined
  }

  /** Read the profile's exact-version exemptions. */
  exemptions() {
    return readExemptions(join(this.profileDir, COMPATIBILITY_FILE), readFileSync)
  }

  /** Cheap fingerprint of the profile selection, so the page can tell when it moved. */
  profileRevision() {
    try {
      const stats = statSync(join(this.profileDir, 'package.json'))
      return `${Math.round(stats.mtimeMs)}:${stats.size}`
    } catch {
      return null
    }
  }

  /**
   * Compare the installed set with the last one we saw, so a plugin installed
   * after the guard started is reported instead of silently joining the table.
   * @param names - every package the profile currently references.
   * @returns names that appeared since the previous evaluation.
   */
  trackInstalled(names) {
    const known = this.state.knownBundles
    if (known.length === 0) {
      this.state.knownBundles = [...names]
      this.saveState()
      return []
    }
    const added = names.filter(name => !known.includes(name))
    const removed = known.filter(name => !names.includes(name))
    if (added.length === 0 && removed.length === 0) return []
    this.state.knownBundles = [...names]
    if (added.length > 0) {
      this.notice('info', `检测到新安装的插件：${added.join('、')}（已按当前目标版本判定）`)
    } else {
      this.saveState()
    }
    return added
  }

  /**
   * Evaluate one installed package against a candidate DSH version.
   * @param name - package name.
   * @param target - candidate DSH version.
   * @param context - selection flag and exemptions.
   * @returns one result row.
   */
  entry(name, target, context) {
    const { selected, exemptions } = context
    const found = this.manifestCandidates(name).find(candidate => existsSync(candidate.path))
    const origin = found?.origin ?? 'profile'
    const reason = this.protectedReason(name, origin)
    const base = { name, selected, origin, protected: reason !== undefined, protectedReason: reason }
    if (found === undefined) return { ...base, version: null, installed: false, status: STATUS.missing, requirements: {} }
    let manifest
    try {
      manifest = JSON.parse(readFileSync(found.path, 'utf8'))
    } catch (error) {
      return { ...base, version: null, installed: true, status: STATUS.invalid, requirements: {}, error: messageOf(error) }
    }
    // Packages shipped inside the DSH installation are replaced wholesale by the
    // update, so comparing their pinned peers with a future version proves nothing:
    // app-boot only ever admits them against the version they ship with.
    const judgedAgainst = origin === 'install' ? this.runtimeVersion : target
    const verdict = verdictFor(manifest, { target: judgedAgainst, exemptions, name })
    const shipped = origin === 'install'
      && (verdict.status === STATUS.compatible || verdict.status === STATUS.unknown)
    return {
      ...base,
      version: typeof manifest.version === 'string' ? manifest.version : null,
      installed: true,
      status: shipped ? STATUS.shipped : verdict.status,
      requirements: verdict.requirements ?? {},
      ...(shipped ? { judgedAgainst } : {}),
      ...(verdict.error === undefined ? {} : { error: verdict.error }),
    }
  }

  /**
   * Evaluate every bundle the profile selects, plus installed dependencies.
   * @param target - candidate DSH version.
   * @returns the report.
   */
  evaluate(target) {
    const version = runtimeVersionOf(target)
    const { bundles, dependencies } = this.readProfile()
    const exemptions = this.exemptions()
    const names = [...bundles]
    for (const name of Object.keys(dependencies)) if (!names.includes(name)) names.push(name)
    const added = this.trackInstalled(names)
    const results = names.map(name => this.entry(name, version, { selected: bundles.includes(name), exemptions }))
    const summary = { total: results.length, compatible: 0, unknown: 0, conflict: 0, exempted: 0, missing: 0, invalid: 0, shipped: 0, actionable: 0, undeclared: 0 }
    for (const row of results) {
      summary[row.status] = (summary[row.status] ?? 0) + 1
      if (row.status === STATUS.conflict && row.selected && !row.protected) summary.actionable += 1
      // Undeclared plugins cannot be proven compatible: they are surfaced as a
      // to-do, never switched off by the guard itself.
      if (row.status === STATUS.unknown && row.selected && !row.protected) summary.undeclared += 1
    }
    return { target: version, runtimeVersion: this.runtimeVersion, at: new Date().toISOString(), results, summary, added }
  }

  /**
   * Run a pre-flight for one target and remember it.
   *
   * Only this method produces a report the page may show: `snapshot()` used to
   * evaluate on every read, which made a verdict appear without anybody pressing
   * 预检 (and, once the target box changed, without the table following).
   * @param target - candidate DSH version.
   * @returns the stored report.
   */
  check(target) {
    const report = this.evaluate(target)
    this.state.lastCheck = report
    this.saveState()
    return report
  }

  /** Desktop feed facts, or just the anchor when the runtime is not packaged. */
  desktop() {
    try {
      const configPath = findUpdateConfig(this.profileContext.installAnchor)
      if (configPath === undefined) return {}
      // A text reader, not `readFileSync` itself: the raw bytes are a Buffer and
      // the YAML parser works on strings.
      return readDesktopFeed(configPath, path => readFileSync(path, 'utf8'))
    } catch (error) {
      return { error: messageOf(error) }
    }
  }

  /** Effective target version and where it came from. */
  target() {
    if (this.state.preferredTarget !== null && semver.valid(this.state.preferredTarget) !== null) {
      return { value: this.state.preferredTarget, source: 'manual' }
    }
    return { value: this.runtimeVersion, source: 'runtime' }
  }

  /** Full snapshot for the page. */
  snapshot() {
    return {
      guard: { version: SELF_VERSION },
      runtime: { version: this.runtimeVersion, installAnchor: this.profileContext.installAnchor },
      profile: { name: this.profileContext.name, dir: this.profileDir, revision: this.profileRevision() },
      desktop: this.desktop(),
      target: this.target(),
      // The last pre-flight the person asked for; null until they press 预检.
      evaluation: this.state.lastCheck,
      quarantine: this.state.quarantine,
      notices: this.state.notices,
      managerAvailable: this.ctx.get('pluginManager') !== undefined,
      protection: { self: GUARD_PACKAGE, installModulesDir: this.installModulesDir ?? null },
    }
  }

  /**
   * Validate and remember a manually chosen target version. An absent or empty
   * value clears the manual choice, so the running version is used again.
   * @param version - candidate version text.
   * @returns the stored target.
   */
  setTarget(version) {
    if (version === undefined || version === null) {
      this.state.preferredTarget = null
      this.saveState()
      return this.target()
    }
    if (typeof version !== 'string') throw new GuardError(400, 'bad-request', 'target must be a string')
    const trimmed = version.trim()
    if (trimmed === '') {
      this.state.preferredTarget = null
      this.saveState()
      return this.target()
    }
    let checked
    try {
      checked = runtimeVersionOf(trimmed)
    } catch (error) {
      throw new GuardError(400, 'bad-target', messageOf(error))
    }
    this.state.preferredTarget = checked
    this.saveState()
    return this.target()
  }

  /**
   * Target for a mutating request: the body's version, or the current target
   * when absent or empty. A malformed value is a request error.
   * @param body - parsed request body.
   * @returns a validated DSH version.
   */
  requestedTarget(body) {
    const raw = body?.target
    if (raw === undefined || raw === null) return this.target().value
    if (typeof raw !== 'string') throw new GuardError(400, 'bad-request', 'target must be a string')
    const trimmed = raw.trim()
    if (trimmed === '') return this.target().value
    try {
      return runtimeVersionOf(trimmed)
    } catch (error) {
      throw new GuardError(400, 'bad-target', messageOf(error))
    }
  }

  /** Detect candidate target versions from the desktop feed and the registry. */
  async detect() {
    const desktop = this.desktop()
    const { candidates, errors } = await detectCandidates({ feedUrl: desktop.feedUrl })
    return { desktop, candidates, errors }
  }

  /**
   * Switch conflicting bundles off and remember what was switched off.
   * @param target - candidate DSH version the decision was made for.
   * @param names - bundle names to quarantine.
   * @returns per-name outcomes and the new quarantine list.
   */
  quarantine(target, names) {
    return this.serialize(async () => {
      const manager = this.ctx.get('pluginManager')
      if (manager === undefined) throw new GuardError(500, 'manager-unavailable', 'the plugin manager service is unavailable')
      this.reloadState()
      const report = this.evaluate(target)
      const applied = []
      for (const name of names) {
        const row = report.results.find(item => item.name === name)
        if (row === undefined) { applied.push({ name, ok: false, reason: 'not-installed' }); continue }
        if (row.protected) { applied.push({ name, ok: false, reason: 'protected', detail: row.protectedReason }); continue }
        if (!row.selected) { applied.push({ name, ok: false, reason: 'not-selected' }); continue }
        if (row.status !== STATUS.conflict) { applied.push({ name, ok: false, reason: 'not-a-conflict' }); continue }
        try {
          await manager.setBundleEnabled(name, false)
          this.state.quarantine = [
            ...this.state.quarantine.filter(item => item.name !== name),
            {
              name,
              version: row.version,
              requirements: row.requirements,
              target: report.target,
              quarantinedFrom: this.runtimeVersion,
              at: new Date().toISOString(),
            },
          ]
          this.saveState()
          applied.push({ name, ok: true })
        } catch (error) {
          applied.push({ name, ok: false, reason: 'manager-error', detail: messageOf(error) })
        }
      }
      const done = applied.filter(item => item.ok).length
      if (done > 0) {
        const labels = applied.filter(item => item.ok).map(item => item.name).join(', ')
        this.notice('warn', `已为 DSH ${report.target} 预先关闭 ${done} 个插件：${labels}`)
      }
      // The table must describe the world after the switch-off, not before it.
      this.state.lastCheck = this.evaluate(report.target)
      this.saveState()
      return { applied, quarantine: this.state.quarantine }
    })
  }

  /**
   * Switch quarantined bundles back on.
   * @param names - bundle names to restore.
   * @returns per-name outcomes and the new quarantine list.
   */
  restore(names) {
    return this.serialize(async () => {
      const manager = this.ctx.get('pluginManager')
      if (manager === undefined) throw new GuardError(500, 'manager-unavailable', 'the plugin manager service is unavailable')
      this.reloadState()
      const applied = []
      for (const name of names) {
        const record = this.state.quarantine.find(item => item.name === name)
        if (record === undefined) { applied.push({ name, ok: false, reason: 'not-quarantined' }); continue }
        try {
          await manager.setBundleEnabled(name, true)
          this.state.quarantine = this.state.quarantine.filter(item => item.name !== name)
          this.saveState()
          applied.push({ name, ok: true })
        } catch (error) {
          applied.push({ name, ok: false, reason: 'manager-error', detail: messageOf(error) })
        }
      }
      const done = applied.filter(item => item.ok).length
      if (done > 0) this.notice('info', `已恢复 ${done} 个插件：${applied.filter(item => item.ok).map(item => item.name).join(', ')}`)
      // Refresh only an existing report: restoring must not create a pre-flight
      // the person never asked for.
      if (this.state.lastCheck !== null) {
        this.state.lastCheck = this.evaluate(this.state.lastCheck.target)
        this.saveState()
      }
      return { applied, quarantine: this.state.quarantine }
    })
  }

  /**
   * After an update, restore every quarantined bundle that the new runtime accepts.
   * @param manager - the plugin manager service.
   */
  async reconcile(manager) {
    this.reloadState()
    const runtime = this.runtimeVersion
    const previous = this.state.lastRuntimeVersion
    if (typeof previous !== 'string') {
      this.state.lastRuntimeVersion = runtime
      this.saveState()
      return
    }
    if (previous === runtime) return
    const { bundles } = this.readProfile()
    const exemptions = this.exemptions()
    const restored = []
    const kept = []
    for (const record of [...this.state.quarantine]) {
      if (bundles.includes(record.name)) {
        this.state.quarantine = this.state.quarantine.filter(item => item.name !== record.name)
        continue
      }
      const row = this.entry(record.name, runtime, { selected: false, exemptions })
      if (row.status === STATUS.missing) {
        this.state.quarantine = this.state.quarantine.filter(item => item.name !== record.name)
        continue
      }
      if (row.status === STATUS.compatible || row.status === STATUS.exempted) {
        try {
          await manager.setBundleEnabled(record.name, true)
          this.state.quarantine = this.state.quarantine.filter(item => item.name !== record.name)
          restored.push(record.name)
        } catch (error) {
          kept.push(`${record.name}（恢复失败：${messageOf(error)}）`)
        }
        continue
      }
      kept.push(`${record.name}（${describeVerdict(record.name, record.version, row)}）`)
    }
    this.state.lastRuntimeVersion = runtime
    this.saveState()
    const parts = [`DSH ${previous} → ${runtime} 更新后复查：`]
    parts.push(restored.length === 0 ? '没有可自动恢复的插件' : `已自动恢复 ${restored.join('、')}`)
    if (kept.length > 0) parts.push(`仍保持关闭：${kept.join('；')}`)
    this.notice(kept.length > 0 ? 'warn' : 'info', parts.join('；'))
  }

  /**
   * Record this boot: the boot time and the bundle set the profile selects.
   * Deliberately does not touch `lastRuntimeVersion` — the post-update check
   * compares that against the running version to notice an upgrade, so writing
   * here would hide the very change it is looking for.
   */
  markBoot() {
    try {
      const { bundles, dependencies } = this.readProfile()
      const names = [...new Set([...bundles, ...Object.keys(dependencies)])]
      this.state.lastBootAt = new Date().toISOString()
      if (this.state.knownBundles.length === 0) this.state.knownBundles = names
      this.saveState()
    } catch (error) {
      this.ctx.logger?.warn?.(`[upgrade-guard] could not record boot: ${messageOf(error)}`)
    }
  }

  /** Schedule the post-update check once boot has settled. */
  scheduleReconcile(manager) {
    if (this.timer !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (this.disposed) return
      this.serialize(() => this.reconcile(manager)).catch((error) => {
        this.ctx.logger?.warn?.(`[upgrade-guard] post-update check failed: ${messageOf(error)}`)
      })
    }, BOOT_DELAY_MS)
    this.timer.unref?.()
  }

  /** Register the page's HTTP routes on the authenticated connection service. */
  installRoutes(scope) {
    /**
     * Names from a request body, de-duplicated and capped. Every name is checked
     * against the evaluation before it can reach the plugin manager, but a cap
     * keeps one request from producing hundreds of reloads.
     * @param body - parsed request body.
     * @returns at most MAX_NAMES unique strings.
     */
    const requestedNames = (body) => {
      const list = body?.names
      if (list === undefined || list === null) return []
      if (!Array.isArray(list) || list.some(item => typeof item !== 'string' || item === '')) {
        throw new GuardError(400, 'bad-request', 'names must be an array of non-empty strings')
      }
      return [...new Set(list)].slice(0, MAX_NAMES)
    }
    const routes = [
      { path: `${ROUTE_PREFIX}/state`, methods: ['GET'], handler: () => this.snapshot() },
      { path: `${ROUTE_PREFIX}/detect`, methods: ['POST'], handler: () => this.detect() },
      { path: `${ROUTE_PREFIX}/check`, methods: ['POST'], handler: async request => {
        const body = await readJson(request)
        this.setTarget(body.target)
        this.check(this.target().value)
        return this.snapshot()
      } },
      { path: `${ROUTE_PREFIX}/target`, methods: ['POST'], handler: async request => {
        const body = await readJson(request)
        return this.setTarget(body.target)
      } },
      { path: `${ROUTE_PREFIX}/quarantine`, methods: ['POST'], handler: async request => {
        const body = await readJson(request)
        return this.quarantine(this.requestedTarget(body), requestedNames(body))
      } },
      { path: `${ROUTE_PREFIX}/restore`, methods: ['POST'], handler: async request => {
        const body = await readJson(request)
        return this.restore(requestedNames(body))
      } },
    ]
    for (const route of routes) {
      scope.effect(() => scope.connection.fetch.register({
        path: route.path,
        methods: route.methods,
        // Required field: without it the bridge builds a GET Request with a body
        // stream and node rejects it, surfacing as a plain-text 400.
        requestBody: 'buffered',
        fetch: async (request) => {
          try {
            return json(await route.handler(request))
          } catch (error) {
            if (error instanceof GuardError) {
              return json({ error: error.message, code: error.code }, error.status)
            }
            this.ctx.logger?.warn?.(`[upgrade-guard] ${route.path} failed: ${messageOf(error)}`)
            return json({ error: messageOf(error), code: 'internal' }, 500)
          }
        },
      }))
    }
  }

  /** Release timers and drop the queue. */
  dispose() {
    this.disposed = true
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
  }
}

/**
 * Host plugin entry.
 * @param ctx - plugin context carrying `profileContext`.
 */
export function apply(ctx) {
  let guard
  try {
    guard = new CompatGuard(ctx)
  } catch (error) {
    ctx.logger?.warn?.(`[upgrade-guard] disabled: ${messageOf(error)}`)
    return
  }
  ctx.effect(() => () => guard.dispose())
  guard.markBoot()
  ctx.inject(['connection'], (scope) => guard.installRoutes(scope))
  ctx.inject(['pluginManager'], (scope) => guard.scheduleReconcile(scope.pluginManager))
}
