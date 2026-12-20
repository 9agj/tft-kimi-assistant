import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { EXPECTED_SCRAPE_SHA, LOOKUP_SHA, URLS, sha, loadFixtures, routesFor, validPng } from './helpers/scrape-pipeline/fixtures.mjs'

// Only three controlled-upstream scenarios. Run this file explicitly; never starts a server or timer service.
const repo = await fs.realpath(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'))
const entry = await fs.realpath(path.join(repo, 'server/scrape.mjs'))
const helpers = path.join(repo, 'tests/helpers/scrape-pipeline')
const preload = await fs.realpath(path.join(helpers, 'fetch-preload.mjs'))
const oracle = await fs.realpath(path.join(helpers, 'oracle.py'))
const report = await fs.realpath(process.env.SCRAPE_ACCEPTANCE_REPORT_ROOT || path.resolve(repo, '../tft基米助手全面接手-20261204/验证/抓取主入口'))
const lookup = await fs.realpath(process.env.SCRAPE_ACCEPTANCE_LOOKUP_FILE || path.resolve(report, '../../后端/isolated-snapshots/20261205T021605-opgg/api/lookups.json'))
const runRoot = await fs.mkdtemp('/tmp/tft-kimi-task20-')
assert.equal(await fs.realpath(runRoot), runRoot)
assert.match(runRoot, /^\/tmp\/tft-kimi-task20-[A-Za-z0-9]+$/)
const evidence = path.join(report, path.basename(runRoot))
await fs.mkdir(evidence)
const results = [], commands = []
const writeJson = (file, value) => fs.writeFile(file, JSON.stringify(value, null, 2) + '\n')
const readJson = async file => JSON.parse(await fs.readFile(file, 'utf8'))
const exists = async file => fs.lstat(file).then(() => true).catch(e => { if (e.code === 'ENOENT') return false; throw e })

async function assertTree(root) {
  const realRoot = await fs.realpath(root)
  assert.ok(realRoot === runRoot || realRoot.startsWith(runRoot + path.sep))
  let files = 0, symlinks = 0
  async function walk(dir) {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      assert.notEqual(e.name, '.git', 'A data root may not contain .git')
      const file = path.join(dir, e.name)
      if (e.isSymbolicLink()) {
        const real = await fs.realpath(file)
        assert.ok(real.startsWith(realRoot + path.sep), 'Data symlink escaped case root')
        symlinks++
      } else if (e.isDirectory()) await walk(file)
      else {
        assert.ok(!/\.(?:mjs|cjs|js|ts|py|java)$/.test(e.name), 'Code copy appeared in data root')
        files++
      }
    }
  }
  await walk(realRoot)
  return { root: realRoot, authorizedParent: runRoot, files, symlinks, gitEntries: 0, copiedCode: 0 }
}

async function inventory(dir) {
  const rows = []
  async function walk(at) {
    for (const e of (await fs.readdir(at, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(at, e.name), name = path.relative(dir, file)
      if (e.isSymbolicLink()) rows.push({ path: name, symlink: await fs.readlink(file) })
      else if (e.isDirectory()) await walk(file)
      else { const b = await fs.readFile(file); rows.push({ path: name, size: b.length, sha256: sha(b) }) }
    }
  }
  await walk(dir)
  return rows
}

async function execute(executable, args, cwd, env = process.env, timeout = 60000) {
  await assertTree(cwd)
  const started = Date.now()
  const record = { executable, args, cwd: await fs.realpath(cwd), startedAt: new Date(started).toISOString() }
  if (env.KIMI_ROOT) record.env = { KIMI_ROOT: env.KIMI_ROOT, SCRAPE_ACCEPTANCE_AUTHORIZED_ROOT: env.SCRAPE_ACCEPTANCE_AUTHORIZED_ROOT, NODE_OPTIONS: env.NODE_OPTIONS }
  const result = await new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    record.pid = child.pid
    let stdout = '', stderr = '', timedOut = false
    child.stdout.setEncoding('utf8').on('data', b => { stdout += b })
    child.stderr.setEncoding('utf8').on('data', b => { stderr += b })
    // Only this owned child is eligible for timeout cancellation; native product timers are untouched.
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM') }, timeout)
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('close', (exitCode, signal) => { clearTimeout(timer); resolve({ ...record, exitCode, signal, timedOut, durationMs: Date.now() - started, stdout, stderr }) })
  })
  commands.push(result)
  return result
}

const serverBefore = await inventory(path.join(repo, 'server'))
assert.equal(sha(await fs.readFile(entry)), EXPECTED_SCRAPE_SHA)
const fixture = await loadFixtures(repo, lookup)
await writeJson(path.join(runRoot, 'fixture-identity.json'), fixture.identity)
await writeJson(path.join(runRoot, 'source-before.json'), serverBefore)
await writeJson(path.join(runRoot, 'authorization.json'), {
  dataRoot: runRoot, scope: 'lead approved fs.mkdtemp(/tmp/tft-kimi-task20-) for test data/output only',
  entry, sourceSha256: EXPECTED_SCRAPE_SHA, reportRoot: report, cleanup: 'retain all data; no removal requested',
  sharedStoragePreflight: "EACCES: permission denied, symlink 'snapshot' -> shared storage fs-preflight-hFmzMc/current",
})
const zipVersion = await execute('/usr/bin/zip', ['-v'], runRoot)
assert.equal(zipVersion.exitCode, 0)
await fs.writeFile(path.join(runRoot, 'zip-version.txt'), zipVersion.stdout)
const pythonVersion = await execute('python3', ['--version'], runRoot)
assert.equal(pythonVersion.exitCode, 0)

async function currentState(root) {
  const current = path.join(root, 'data/current')
  const target = await fs.readlink(current)
  const resolved = await fs.realpath(current)
  assert.ok(resolved.startsWith(root + path.sep))
  const manifest = await fs.readFile(path.join(resolved, 'manifest.json'))
  const zip = await fs.readFile(path.join(resolved, 'data.zip'))
  return { target, resolved, manifest: { size: manifest.length, sha256: sha(manifest) }, bundle: { size: zip.length, sha256: sha(zip) } }
}

async function runCase(scenario) {
  const root = await fs.mkdtemp(path.join(runRoot, `${scenario}-`))
  const outcome = { scenario, root, passed: false }
  results.push(outcome)
  try {
    outcome.preflight = await assertTree(root)
    await writeJson(path.join(root, 'http-routes.json'), { scenario, routes: routesFor(fixture, scenario) })
    const seed = await execute('python3', [oracle, 'seed', root], root)
    await writeJson(path.join(root, 'seed-command.json'), seed)
    assert.equal(seed.exitCode, 0, seed.stderr)
    await fs.symlink('snapshots/00000000-old', path.join(root, 'data/current'))
    const oldDir = path.join(root, 'data/snapshots/00000000-old')
    const oldBefore = await inventory(oldDir)
    await writeJson(path.join(root, 'old-before.json'), oldBefore)
    const currentBefore = await currentState(root)
    await writeJson(path.join(root, 'current-before.json'), currentBefore)
    const png = validPng()
    assert.ok(png.length > 100)
    for (const [cat, key] of [['champions', 'units'], ['items', 'items'], ['traits', 'traits'], ['augments', 'augments']]) {
      const dir = path.join(root, 'android/assets/cdn/file/metatft', cat)
      await fs.mkdir(dir, { recursive: true })
      for (const row of fixture.lookup[key]) {
        const canonical = row.apiName.toLowerCase()
        const name = /^[a-z0-9_-]+$/.test(canonical) || cat === 'champions' ? canonical : String(row.icon ?? '').split('/').at(-1).replace(/\.(?:tex|png).*$/i, '').toLowerCase()
        if (!name || !/^[a-z0-9_-]+$/.test(name)) continue
        assert.equal(path.dirname(path.resolve(dir, `${name}.png`)), dir)
        await fs.writeFile(path.join(dir, `${name}.png`), png)
      }
    }
    outcome.beforeChildBoundary = await assertTree(root)
    assert.equal(await fs.realpath(entry), entry)
    assert.equal(sha(await fs.readFile(entry)), EXPECTED_SCRAPE_SHA)
    const child = await execute(process.execPath, ['--import', preload, entry], root,
      { ...process.env, KIMI_ROOT: root, SCRAPE_ACCEPTANCE_AUTHORIZED_ROOT: root, NODE_OPTIONS: '', ZIPOPT: '', ZIP: '' })
    outcome.command = child
    await writeJson(path.join(root, 'cli-command.json'), child)
    await fs.writeFile(path.join(root, 'cli.stdout.log'), child.stdout)
    await fs.writeFile(path.join(root, 'cli.stderr.log'), child.stderr)
    assert.equal(child.timedOut, false)
    assert.equal(child.signal, null)
    assert.equal(child.exitCode, scenario === 'C' ? 1 : 0, child.stderr)
    const proof = await readJson(path.join(root, 'preload-proof.json'))
    assert.equal(proof.entry, entry); assert.equal(proof.root, root); assert.equal(proof.cwd, root)
    assert.equal(proof.sourceSha256, EXPECTED_SCRAPE_SHA)
    const calls = (await fs.readFile(path.join(root, 'network.jsonl'), 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse)
    outcome.network = calls
    assert.equal(calls.filter(row => row.decision === 'rejected').length, 0)
    assert.ok(calls.every(row => row.method === 'GET'))
    const currentAfter = await currentState(root)
    await writeJson(path.join(root, 'current-after.json'), currentAfter)
    const oldAfter = await inventory(oldDir)
    await writeJson(path.join(root, 'old-after.json'), oldAfter)
    assert.deepEqual(oldAfter, oldBefore)
    outcome.oldBytesPreserved = true
    outcome.current = { before: currentBefore, after: currentAfter }
    const status = await readJson(path.join(root, 'data/scrape-status.json'))
    outcome.status = status
    assert.equal(status.running, false)
    assert.equal(status.ok, scenario !== 'C')
    if (scenario === 'C') {
      assert.deepEqual(currentAfter, currentBefore)
      assert.equal(status.error, 'Expected TFTSet19, received TFTSet18')
      assert.deepEqual(calls.map(c => c.url), [URLS.lookup, URLS.comps])
      assert.deepEqual(await fs.readdir(path.join(root, 'data/snapshots')), ['00000000-old'])
      assert.equal(await exists(path.join(root, 'data/current.next')), false)
      outcome.rejectionOracle = { error: status.error, exactOldInventoryEqual: true, unchangedCurrent: true, onlyPreexistingSnapshot: true }
    } else {
      assert.notEqual(currentAfter.target, currentBefore.target)
      assert.equal(await exists(path.join(root, 'data/current.next')), false)
      const manifest = await readJson(path.join(currentAfter.resolved, 'manifest.json'))
      assert.equal(currentAfter.target, `snapshots/${manifest.version}`)
      assert.equal(status.version, manifest.version)
      assert.equal(calls.length, scenario === 'A' ? 15 : 13)
      const expectedUrls = Object.keys(fixture.routes).filter(url => scenario === 'A' || !url.startsWith('https://tft-api.op.gg/api/v4/decks/'))
      assert.deepEqual(calls.map(c => c.url).sort(), expectedUrls.sort())
      assert.match(child.stdout, /Icons: 0 downloaded, 0 unresolved/)
      const checked = await execute('python3', [oracle, 'verify', root], root)
      await writeJson(path.join(root, 'oracle-command.json'), checked)
      assert.equal(checked.exitCode, 0, checked.stderr)
      outcome.oracle = JSON.parse(checked.stdout)
      await writeJson(path.join(root, 'oracle.json'), outcome.oracle)
      outcome.metaRecords = (await readJson(path.join(currentAfter.resolved, 'api/comps.json'))).data.filter(c => c.compId.startsWith('comp_19_'))
      outcome.unitItems = await readJson(path.join(currentAfter.resolved, 'api/unitItems.json'))
      if (scenario === 'B') {
        const a = results.find(row => row.scenario === 'A')
        assert.equal(a.passed, true, 'A must pass before B cross-check')
        assert.deepEqual(outcome.metaRecords, a.metaRecords)
        assert.deepEqual(outcome.unitItems, a.unitItems)
        assert.equal(outcome.oracle.unitItemsSha256, a.oracle.unitItemsSha256)
        outcome.crossCheckA = { exactMetaRowsEqual: true, unitItemsBytesEqual: true }
      }
    }
    outcome.afterChildBoundary = await assertTree(root)
    outcome.passed = true
  } catch (error) {
    outcome.error = error.stack
    throw error
  } finally {
    await writeJson(path.join(root, 'case-result.json'), outcome)
    console.log(`EVIDENCE ${scenario}: ${root}; passed=${outcome.passed}`)
  }
}

// Copy data bytes, never symlinks, back to the authorized shared evidence directory.
async function copyEvidence(source, dest) {
  await fs.mkdir(dest, { recursive: true })
  for (const e of await fs.readdir(source, { withFileTypes: true })) {
    const from = path.join(source, e.name), to = path.join(dest, e.name)
    if (e.isSymbolicLink()) {
      await fs.writeFile(`${to}.symlink.txt`, (await fs.readlink(from)) + '\n')
    } else if (e.isDirectory()) await copyEvidence(from, to)
    else {
      await fs.copyFile(from, to)
      assert.equal(sha(await fs.readFile(from)), sha(await fs.readFile(to)))
    }
  }
}

after(async () => {
  assert.deepEqual(results.map(row => row.scenario), ['A', 'B', 'C'], 'All cases must settle before evidence capture')
  assert.ok(results.every(row => row.passed || row.error), 'Pending case found in evidence capture')
  const afterSources = await inventory(path.join(repo, 'server'))
  await writeJson(path.join(runRoot, 'source-after.json'), afterSources)
  const sourceUnchanged = JSON.stringify(serverBefore) === JSON.stringify(afterSources)
  const files = [fileURLToPath(import.meta.url), path.join(helpers, 'fixtures.mjs'), preload, oracle]
  const freeze = []
  for (const file of files) { const b = await fs.readFile(file); freeze.push({ path: await fs.realpath(file), size: b.length, sha256: sha(b) }) }
  await writeJson(path.join(runRoot, 'test-freeze.json'), freeze)
  await writeJson(path.join(runRoot, 'commands.json'), commands)
  const summary = { scope: 'controlled upstream, original local scrape CLI only', runRoot, evidenceRoot: evidence,
    source: { entry, expectedSha256: EXPECTED_SCRAPE_SHA, beforeAfterUnchanged: sourceUnchanged, filesChecked: serverBefore.length },
    node: process.version, python: pythonVersion.stdout.trim(), zip: '/usr/bin/zip',
    harness: { executable: process.execPath, execArgv: process.execArgv, argv: process.argv, cwd: await fs.realpath(process.cwd()),
      env: { SCRAPE_ACCEPTANCE_REPORT_ROOT: process.env.SCRAPE_ACCEPTANCE_REPORT_ROOT ?? null,
        SCRAPE_ACCEPTANCE_LOOKUP_FILE: process.env.SCRAPE_ACCEPTANCE_LOOKUP_FILE ?? null },
      resolvedInputs: { report, lookup, expectedLookupSha: LOOKUP_SHA } },
    cases: results.map(({ unitItems, metaRecords, ...row }) => row), passed: results.filter(r => r.passed).length,
    failed: results.filter(r => !r.passed).length, testFreeze: freeze, retained: true,
    boundary: 'no external upstream HTTP; no production timer/AWS/dataTFT equivalence claim; original timers unmodified' }
  await writeJson(path.join(runRoot, 'summary.json'), summary)
  await copyEvidence(runRoot, evidence)
  assert.deepEqual(await readJson(path.join(evidence, 'summary.json')), summary)
  for (const row of results) {
    const copied = path.join(evidence, path.basename(row.root))
    assert.deepEqual(await readJson(path.join(copied, 'case-result.json')), await readJson(path.join(row.root, 'case-result.json')))
    if (row.passed) {
      assert.equal((await readJson(path.join(copied, 'cli-command.json'))).exitCode, row.command.exitCode)
      assert.deepEqual(await readJson(path.join(copied, 'current-after.json')), row.current.after)
    }
  }
  console.log(`FINAL_EVIDENCE ${evidence}/summary.json`)
  assert.equal(sourceUnchanged, true, 'Frozen server or fixture bytes changed during acceptance')
})

test('A: original scrape CLI publishes five synthetic Meta + two real-fixture OPGG families', { timeout: 60000, concurrency: false }, () => runCase('A'))
test('B: two OPGG HTTP 503 responses retain exact Meta rows and publish explicit unavailable', { timeout: 60000, concurrency: false }, () => runCase('B'))
test('C: mandatory Meta S18 rejection preserves exact prior current/manifest/archive bytes', { timeout: 60000, concurrency: false }, () => runCase('C'))
