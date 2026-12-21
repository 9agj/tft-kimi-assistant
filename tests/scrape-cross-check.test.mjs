import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { runScrape } from '../server/scrape.mjs'
import { loadLookupEvidence } from '../server/lookup-cross-check.mjs'

const fixtureRoot = process.env.LOOKUP_CROSS_CHECK_FIXTURES
if (!fixtureRoot) throw new Error('LOOKUP_CROSS_CHECK_FIXTURES must name the immutable approved AWS fixture root')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const pbeUrl = url => /_latest|tft-pbe|(?:^|[./_-])pbe(?:[./_?-]|$)/i.test(url)

async function makeExistingSnapshot(root) {
  const data = path.join(root, 'data')
  const snapshot = path.join(data, 'snapshots', 'old')
  await fs.mkdir(path.join(snapshot, 'api'), { recursive: true })
  const marker = Buffer.from('{"oldSnapshotMustRemain":true}\n')
  await fs.writeFile(path.join(snapshot, 'api', 'sentinel.json'), marker)
  await fs.writeFile(path.join(snapshot, 'manifest.json'), Buffer.from('{"oldCurrent":true}\n'))
  await fs.symlink('snapshots/old', path.join(data, 'current'))
  return { data, markerHash: hash(marker) }
}

async function unchanged(data, markerHash) {
  assert.equal(await fs.readlink(path.join(data, 'current')), 'snapshots/old')
  const marker = await fs.readFile(path.join(data, 'snapshots', 'old', 'api', 'sentinel.json'))
  assert.equal(hash(marker), markerHash)
  assert.equal(await fs.readFile(path.join(data, 'snapshots', 'old', 'manifest.json'), 'utf8'), '{"oldCurrent":true}\n')
  await assert.rejects(fs.lstat(path.join(data, 'current.next')), { code: 'ENOENT' })
}

test('scrape rejects the whole manifest before opening the first body or issuing any GET', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tft-manifest-'))
  const { data, markerHash } = await makeExistingSnapshot(root)
  const calls = []
  const fetchImpl = async url => { calls.push(url); throw new Error('network prohibited') }
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(fixtureRoot, 'lookup-evidence.json'), 'utf8'))
    const byId = (doc, id) => doc.captures.find(c => c.id === id)
    // The directory has no response bodies. An early read would give ENOENT instead.
    const cases = [
      [m => { m.captures.at(-1).url = 'https://op.gg/tft/_latest?channel=pbe' }, /PBE lookup forbidden: opgg-A03/],
      [m => { m.captures.at(-1).path = 'MetaTFT/005.body' }, /PBE lookup forbidden/],
      [m => { m.captures.at(-1).method = 'POST' }, /invalid capture method/],
      [m => { m.captures.at(-1).path = '../opgg/A03.bin' }, /role\/endpoint mismatch/],
      [m => { m.captures.push(m.captures[0]) }, /duplicate capture id/],
      [m => { byId(m, 'metatft-008').url = byId(m, 'metatft-007').url }, /duplicate capture URL/],
      [m => { byId(m, 'datatft-003').role = 'datatft-bootstrap' }, /role\/endpoint mismatch/],
      [m => { byId(m, 'datatft-006').sha256 = '0'.repeat(64) }, /consumer codebook mismatch/],
      [m => { m.decoded.parentIds.reverse() }, /invalid decoded parent identity/],
      ...['001', '003', '006', '009'].map(id => [m => {
        m.captures = m.captures.filter(row => row.id !== `datatft-${id}`)
      }, /capture role count mismatch/]),
    ]
    for (const [mutate, expected] of cases) {
      const corrupted = structuredClone(manifest)
      mutate(corrupted)
      await fs.writeFile(path.join(root, 'lookup-evidence.json'), JSON.stringify(corrupted))
      await assert.rejects(runScrape({ root, lookupEvidenceRoot: root, fetchImpl, retries: 0, log() {} }), expected)
      await unchanged(data, markerHash)
      assert.deepEqual(calls, [])
    }
    console.log(JSON.stringify({ event: 'seal-before-read', cases: cases.length, calls, current: await fs.readlink(path.join(data, 'current')) }))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('scrape verifies the seal before network, then uses only sealed response bytes and preserves current on failure', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tft-lookup-cross-check-'))
  const { data, markerHash } = await makeExistingSnapshot(root)
  const priorFetch = globalThis.fetch
  const calls = []
  const ledger = []
  const delivered = []
  const blocked = []
  try {
    globalThis.fetch = async (...args) => {
      calls.push(String(args[0]))
      throw new Error('unexpected fetch before a valid seal')
    }
    await assert.rejects(runScrape({ root, lookupEvidenceRoot: path.join(root, 'missing-seal'), retries: 0, icons: false, log: () => {} }),
      /ENOENT|lookup-evidence/)
    assert.deepEqual(calls, [], 'a missing seal must not trigger any network lookup')
    await unchanged(data, markerHash)

    const sealed = await loadLookupEvidence(fixtureRoot)
    const original = sealed.captures.find(c => c.record.role === 'datatft-config')
    // 历史夹具只允许复算；新策略要求它在第一次网络读取之前被拒绝。
    if (original.doc.platforms.tft.versions['19'] === '19.1c') {
      await assert.rejects(runScrape({ root, lookupEvidenceRoot: fixtureRoot, retries: 0, icons: false, log() {} }),
        error => error.name === 'EligibilityError' && error.code === 'PATCH_CONFLICT'
          && error.issues[0].path === 'lookup/target/patch')
      assert.deepEqual(calls, [])
      await unchanged(data, markerHash)
      const status = JSON.parse(await fs.readFile(path.join(data, 'scrape-status.json'), 'utf8'))
      assert.equal(status.code, 'PATCH_CONFLICT')
      assert.equal(status.ok, false)
      assert.equal(status.running, false)
      t.skip('已验证拒绝历史 19.1c；缺少当期合格封存，无法运行下游请求顺序断言')
      return
    }
    const byUrl = new Map(sealed.captures.map(capture => [capture.record.url, capture]))
    const byId = new Map(sealed.captures.map(c => [c.record.id, c.record.url]))
    const recommended = 'https://op.gg/zh-cn/tft/tier-list'
    const stats = 'https://tft-api.op.gg/api/v4/decks?region=global&window=72'
    const missingDetail = 'https://api-hc.metatft.com/tft-comps-api/comp_details?queue=1100&cluster_id=430&comp=430015'
    const approved = ['001', '002', '003', '004', '006'].map(id => byId.get(`metatft-${id}`))
      .concat(recommended, stats, byId.get('metatft-007'), missingDetail)
    const scrapedLogs = []
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input)
      calls.push(url)
      assert.equal(init.method ?? 'GET', 'GET')
      assert.equal(JSON.parse(scrapedLogs[0]).event, 'lookup-cross-check')
      const capture = byUrl.get(url)
      if (!capture) {
        blocked.push(url)
        ledger.push({ url, disposition: 'blocked-unsealed' })
        throw new Error(`blocked unsealed endpoint: ${url}`)
      }
      assert.equal(capture.record.provider, 'metatft')
      const bytes = Buffer.from(capture.bytes)
      const identity = { url, bytes: bytes.length, sha256: hash(bytes) }
      delivered.push(identity)
      ledger.push({ ...identity, disposition: 'sealed-response' })
      return new Response(bytes, { status: 200, headers: { 'content-type': 'application/json' } })
    }
    await assert.rejects(runScrape({ root, lookupEvidenceRoot: fixtureRoot, retries: 0, detailDelay: 0,
      log: message => scrapedLogs.push(message) }), error => error.message === `${missingDetail}: blocked unsealed endpoint: ${missingDetail}`)
    assert.deepEqual(calls, approved)
    assert.deepEqual(blocked, [recommended, stats, missingDetail])
    assert.deepEqual(ledger.map(entry => entry.url), approved)
    assert.deepEqual(delivered.map(e => e.url), [...approved.slice(0, 5), byId.get('metatft-007')])
    for (const entry of delivered) {
      const capture = byUrl.get(entry.url)
      assert.ok(capture, entry.url)
      assert.deepEqual({ bytes: entry.bytes, sha256: entry.sha256 },
        { bytes: capture.record.bytes, sha256: capture.record.sha256 })
    }
    assert.ok(scrapedLogs.some(line => {
      try { return JSON.parse(line).event === 'lookup-cross-check' } catch { return false }
    }), 'lookup cross-check must be logged before downstream requests')
    assert.ok(calls.length > 0)
    assert.ok(calls.every(url => !pbeUrl(url)), `PBE lookup request observed: ${calls.find(pbeUrl)}`)
    assert.equal(calls.length, delivered.length + blocked.length)
    assert.ok(blocked.every(url => !pbeUrl(url)))
    await unchanged(data, markerHash)
    const status = JSON.parse(await fs.readFile(path.join(data, 'scrape-status.json'), 'utf8'))
    assert.equal(status.ok, false)
    assert.equal(status.running, false)
    assert.ok(status.error.includes(missingDetail))
    console.log(JSON.stringify({ approved, ledger, calls, pbeRequests: calls.filter(pbeUrl),
      counts: JSON.parse(scrapedLogs[0]).counts, current: await fs.readlink(path.join(data, 'current')),
      oldFileSha256: markerHash, error: status.error }))
  } finally {
    globalThis.fetch = priorFetch
    await fs.rm(root, { recursive: true, force: true })
  }
})
