/**
 * Registration test for the Client half: load it the way the web runtime does
 * and check the tab it contributes.
 *
 * Run with the Electron binary as Node:
 *   $env:ELECTRON_RUN_AS_NODE='1'
 *   & $env:DSH_NODE_EXECUTABLE test/client.js
 */
import { pathToFileURL } from 'node:url'
import path from 'node:path'

let definition
globalThis.window = globalThis
globalThis.__ModuleLoader__ = { load: (value) => { definition = value } }

await import(pathToFileURL(path.join(import.meta.dirname, '..', 'client.js')).href)

function expect(label, condition, detail) {
  if (!condition) {
    console.log(`FAIL ${label}${detail === undefined ? '' : ` (${detail})`}`)
    process.exitCode = 1
  } else {
    console.log(`ok   ${label}`)
  }
}

expect('module loader received a definition', definition !== undefined)
expect('id matches the package', definition?.id === 'dsh-upgrade-guard')

const react = { createElement: () => null, useState: () => [null, () => {}], useEffect: () => {}, useMemo: value => value(), useCallback: value => value }
const plugin = definition?.factory(name => {
  if (name === 'react') return react
  throw new Error(`unexpected require: ${name}`)
})

expect('factory returns a plugin', typeof plugin?.apply === 'function')
expect('plugin injects slots', Array.isArray(plugin?.inject) && plugin.inject.includes('slots'))

const registrations = []
const ctx = {
  slots: {
    inject: (slot, callback) => {
      registrations.push({ slot, entry: callback() })
    },
    register: (options, component) => ({ options, component }),
  },
}
plugin.apply(ctx)
expect('one slot registration', registrations.length === 1)
const [{ slot, entry }] = registrations
expect('registered on plugins.tab', slot === 'plugins.tab')
expect('tab id', entry?.options?.id === 'upgrade-guard')
expect('tab order after the built-in tabs', entry?.options?.order === 20)
expect('tab label resolves to text', typeof entry?.options?.label === 'function' && typeof entry.options.label() === 'string' && entry.options.label().length > 0)
expect('tab renders through a component', typeof entry?.component === 'function')

console.log(process.exitCode === 1 ? '\nFAILED' : '\nall checks passed')
