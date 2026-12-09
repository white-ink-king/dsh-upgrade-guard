/**
 * DSH compatibility rules, mirrored from the boot admission check in
 * `@deepseek-ai/dsh-app-boot` (src/plugin-compatibility.ts). A profile bundle
 * cannot import that package, so the rules live here and are kept identical on
 * purpose: the guard must predict exactly what the next start would do.
 *
 * Rules, in order:
 * 1. An own `engines.dsh` range decides alone; `peerDependencies` are ignored.
 * 2. Otherwise every `@deepseek-ai/dsh` / `@deepseek-ai/dsh-*` peer must match.
 * 3. `workspace:^`, `workspace:~`, `workspace:*` peers mean the running version.
 * 4. Prereleases participate in ranges; empty or invalid ranges are unmet.
 * 5. Neither declaration means no constraint, which this guard reports as unknown.
 *
 * `semver` is vendored under `vendor/semver` because a profile install links this
 * directory instead of copying it, so a declared dependency would not resolve.
 */
import semver from './vendor/semver/index.js'

const DSH_PACKAGE = '@deepseek-ai/dsh'

/** Status values a verdict can carry. */
export const STATUS = Object.freeze({
  compatible: 'compatible',
  unknown: 'unknown',
  conflict: 'conflict',
  exempted: 'exempted',
  missing: 'missing',
  invalid: 'invalid',
  /** Shipped inside the installation: replaced together with DSH. */
  shipped: 'shipped',
})

/**
 * Reject values that are not plain objects.
 * @param value - candidate value.
 * @param field - diagnostic field name.
 * @returns the value as a record.
 */
function objectOf(value, field) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${field} must be an object`)
  }
  return value
}

/**
 * Validate a runtime (or target) DSH version.
 * @param value - candidate version.
 * @returns the version as written.
 */
export function runtimeVersionOf(value) {
  if (typeof value !== 'string' || semver.valid(value) === null) {
    throw new Error(`Invalid dsh version: ${JSON.stringify(value)}; expected a semantic version`)
  }
  return value
}

/**
 * Evaluate one range against a DSH version the same way the boot check does.
 * @param runtimeVersion - DSH version to test.
 * @param range - requirement range.
 * @returns whether the range is satisfied.
 */
function satisfies(runtimeVersion, range) {
  return range.trim() !== '' && semver.satisfies(runtimeVersion, range, { includePrerelease: true })
}

/**
 * Collect the unmet DSH requirements of one manifest.
 * @param fields - parsed package.json.
 * @param runtimeVersion - DSH version to test.
 * @returns unmet requirements keyed by `engines.dsh` or peer package name.
 */
function unmetRequirements(fields, runtimeVersion) {
  const engines = Object.hasOwn(fields, 'engines') ? objectOf(fields.engines, 'Plugin manifest engines') : {}
  if (Object.hasOwn(engines, 'dsh')) {
    const range = engines.dsh
    if (typeof range !== 'string') throw new Error('Plugin manifest engines.dsh must be a string')
    return satisfies(runtimeVersion, range) ? {} : { 'engines.dsh': range }
  }
  if (!Object.hasOwn(fields, 'peerDependencies')) return {}
  const dependencies = objectOf(fields.peerDependencies, 'Plugin manifest peerDependencies')
  const unmet = {}
  for (const [name, range] of Object.entries(dependencies)) {
    if (typeof range !== 'string') {
      throw new Error(`Plugin manifest peerDependencies[${JSON.stringify(name)}] must be a string`)
    }
    if (name !== DSH_PACKAGE && !name.startsWith(`${DSH_PACKAGE}-`)) continue
    const requirement = ['workspace:^', 'workspace:~', 'workspace:*'].includes(range) ? runtimeVersion : range
    if (!satisfies(runtimeVersion, requirement)) unmet[name] = range
  }
  return unmet
}

/**
 * Tell whether a manifest declares any DSH version requirement at all.
 * @param fields - parsed package.json.
 * @returns true when `engines.dsh` or a DSH peer exists.
 */
export function declaresRequirement(fields) {
  const engines = Object.hasOwn(fields, 'engines') ? objectOf(fields.engines, 'Plugin manifest engines') : {}
  if (Object.hasOwn(engines, 'dsh')) return true
  if (!Object.hasOwn(fields, 'peerDependencies')) return false
  const dependencies = objectOf(fields.peerDependencies, 'Plugin manifest peerDependencies')
  return Object.keys(dependencies).some(name => name === DSH_PACKAGE || name.startsWith(`${DSH_PACKAGE}-`))
}

/**
 * Read the profile's exact-version exemptions (`compatibility.json`).
 * @param filename - absolute path of the exemption file.
 * @param readText - reader returning file text or throwing when absent.
 * @returns exemption map, or an empty map when the file is absent or unusable.
 */
export function readExemptions(filename, readText) {
  let text
  try {
    text = readText(filename)
  } catch {
    return {}
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return {}
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
  const exemptions = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (!Array.isArray(value)) continue
    exemptions[key] = value.filter(item => typeof item === 'string')
  }
  return exemptions
}

/**
 * Decide what one manifest means for a candidate DSH version.
 * @param manifest - parsed plugin package.json.
 * @param options - candidate version, exact-version exemptions, and fallback name.
 * @returns `{ status, requirements, exempted?, error? }`.
 */
export function verdictFor(manifest, options) {
  const { target, exemptions = {}, name = '' } = options
  let fields
  try {
    fields = objectOf(manifest, 'Plugin manifest')
  } catch (error) {
    return { status: STATUS.invalid, requirements: {}, error: error.message }
  }
  let requirements
  try {
    requirements = unmetRequirements(fields, target)
  } catch (error) {
    return { status: STATUS.invalid, requirements: {}, error: error.message }
  }
  let declared = false
  try {
    declared = declaresRequirement(fields)
  } catch {
    declared = false
  }
  if (Object.keys(requirements).length === 0) {
    return { status: declared ? STATUS.compatible : STATUS.unknown, requirements: {} }
  }
  const issueName = typeof fields.name === 'string' && fields.name.trim() !== '' ? fields.name : name
  const issueVersion = typeof fields.version === 'string' ? fields.version.trim() : ''
  if (issueName.trim() === '') {
    return { status: STATUS.invalid, requirements, error: 'Plugin manifest name must be a non-empty string when dsh requirements are unmet' }
  }
  if (issueVersion === '') {
    return { status: STATUS.invalid, requirements, error: 'Plugin manifest version must be a non-empty string when dsh requirements are unmet' }
  }
  const exemptedVersions = exemptions[`${issueName}@${issueVersion}`]
  const exempted = Array.isArray(exemptedVersions) && exemptedVersions.includes(target)
  return { status: exempted ? STATUS.exempted : STATUS.conflict, requirements, exempted }
}

/**
 * Describe a verdict in one line, for logs and notices.
 * @param name - package name.
 * @param version - package version, when known.
 * @param verdict - result of {@link verdictFor}.
 * @returns an English diagnostic sentence.
 */
export function describeVerdict(name, version, verdict) {
  const key = version === undefined || version === null ? name : `${name}@${version}`
  switch (verdict.status) {
    case STATUS.conflict:
      return `${key} does not accept the target DSH version: requirements ${JSON.stringify(verdict.requirements)}.`
    case STATUS.exempted:
      return `${key} does not accept the target DSH version but holds an active exact-version exemption: ${JSON.stringify(verdict.requirements)}.`
    case STATUS.unknown:
      return `${key} declares no DSH version requirement, so its compatibility cannot be checked.`
    case STATUS.invalid:
      return `${key} has an unusable manifest: ${verdict.error ?? 'unknown error'}.`
    case STATUS.missing:
      return `${key} is selected by the profile but is not installed.`
    default:
      return `${key} accepts the target DSH version.`
  }
}
