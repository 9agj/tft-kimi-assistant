import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Importing the CLI module must perform no fetch or scrape-status write.
test('scrape import is inert and failed icons retain their truthful resource URL', async () => {
  const originalFetch = globalThis.fetch
  let fetched = 0
  globalThis.fetch = async () => { fetched++; throw new Error('unexpected network request') }
  let collectIcons
  try { ({ collectIcons } = await import('./scrape.mjs')); assert.equal(fetched, 0) }
  finally { globalThis.fetch = originalFetch }
  const evidenceRoot = fileURLToPath(new URL('../../tft基米助手全面接手-20261204/后端/', import.meta.url))
  const temp = await fs.mkdtemp(path.join(evidenceRoot, 'icons-test-'))
  try {
    const lookup = { units: [{ apiName: 'DA_Test19' }], items: [], traits: [], augments: [] }
    let calls = 0
    const result = await collectIcons(lookup, { cdnDir: temp, wait: async () => {}, log: () => {},
      download: async () => { calls++; throw new Error('HTTP 404') } })
    assert.equal(calls, 1)
    assert.deepEqual(result, { downloaded: 0, failed: 1 })
    assert.equal(lookup.units[0].localIcon, '/cdn/file/metatft/champions/da_test19.png')
    assert.equal(await fs.stat(path.join(temp, 'champions/da_test19.png')).then(() => true, () => false), false)
  } finally {
    const actual = await fs.realpath(temp), root = await fs.realpath(evidenceRoot)
    assert.equal(path.dirname(actual), root)
    assert.ok(path.basename(actual).startsWith('icons-test-'))
    await fs.rm(actual, { recursive: true })
  }
})
