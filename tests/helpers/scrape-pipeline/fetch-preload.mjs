// The only replaced product boundary is global fetch. Native fs/process/Date/timers remain untouched.
import fs from 'node:fs/promises'
import path from 'node:path'
import { appendFileSync } from 'node:fs'
import { sha, EXPECTED_SCRAPE_SHA } from './fixtures.mjs'

const root = await fs.realpath(process.env.KIMI_ROOT)
const authorized = await fs.realpath(process.env.SCRAPE_ACCEPTANCE_AUTHORIZED_ROOT)
if (root !== authorized || root.split(path.sep).includes('.git')) throw new Error('Preload root boundary mismatch')
const entry = await fs.realpath(process.argv[1])
if (sha(await fs.readFile(entry)) !== EXPECTED_SCRAPE_SHA) throw new Error('Preload entry SHA mismatch')
const configPath = await fs.realpath(path.join(root, 'http-routes.json'))
if (path.dirname(configPath) !== root) throw new Error('HTTP routes escaped isolated root')
const config = JSON.parse(await fs.readFile(configPath, 'utf8'))
const logPath = path.join(root, 'network.jsonl')
await fs.writeFile(path.join(root, 'preload-proof.json'), JSON.stringify({ entry, sourceSha256: EXPECTED_SCRAPE_SHA,
  cwd: await fs.realpath(process.cwd()), root, pid: process.pid, execArgv: process.execArgv,
  boundary: 'closed global fetch; no captured native fetch; unknown URLs throw and are recorded',
  untouched: ['fs', 'child_process', 'Date', 'setTimeout', 'collector', 'append', 'model', 'ZIP', 'symlink/rename'] }, null, 2))
await fs.writeFile(logPath, '')
// No native fetch reference is retained; every request resolves only through this closure.
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const method = init.method ?? input?.method ?? 'GET'
  const route = config.routes[url]
  const row = { at: new Date().toISOString(), url, method, scenario: config.scenario }
  if (!route || method !== 'GET') {
    const error = `Unexpected external HTTP blocked: ${method} ${url}`
    appendFileSync(logPath, JSON.stringify({ ...row, decision: 'rejected', error }) + '\n')
    throw new Error(error)
  }
  appendFileSync(logPath, JSON.stringify({ ...row, decision: 'fixture', status: route.status,
    identity: route.identity, bytes: Buffer.byteLength(route.body), sha256: sha(route.body) }) + '\n')
  return new Response(route.body, { status: route.status, headers: { 'Content-Type': route.contentType } })
}
