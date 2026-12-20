import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// 此入口只服务显式指定的隔离产物；生产 http.mjs 与其默认行为保持原样。
const mime = { '.json': 'application/json', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.zip': 'application/zip', '.apk': 'application/vnd.android.package-archive', '.woff2': 'font/woff2' }

export async function createValidationServer(env = process.env) {
  const roots = {}
  for (const key of ['KIMI_ROOT', 'DIST_ROOT', 'ASSETS_ROOT', 'DATA_ROOT', 'OUT_ROOT']) {
    if (!env[key] || !path.isAbsolute(env[key])) throw new Error(`${key} must be an explicit absolute path`)
    roots[key] = await fs.realpath(env[key])
    if (!(await fs.stat(roots[key])).isDirectory()) throw new Error(`${key} must be a directory`)
  }
  const production = ['android/assets', 'frontend/apps/react/dist', 'data', 'out']
  for (const key of ['DIST_ROOT', 'ASSETS_ROOT', 'DATA_ROOT', 'OUT_ROOT']) {
    for (const rel of production) {
      const blocked = await fs.realpath(path.join(roots.KIMI_ROOT, rel)).catch(e => { if (e.code === 'ENOENT') return path.join(roots.KIMI_ROOT, rel); throw e })
      if (roots[key] === blocked || roots[key].startsWith(blocked + path.sep) || blocked.startsWith(roots[key] + path.sep)) throw new Error(`${key} intersects production: ${blocked}`)
    }
  }
  const port = Number(env.PORT || '18798')
  if (!Number.isInteger(port) || port < 0 || port > 65535 || port === 8798) throw new Error('PORT must be a test port distinct from 8798')
  if (env.HOST && env.HOST !== '127.0.0.1') throw new Error('HOST must be 127.0.0.1')
  const server = http.createServer(async (req, res) => {
    const reply = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      res.end(req.method === 'HEAD' ? undefined : body)
    }
    try {
      if (!['GET', 'HEAD'].includes(req.method)) { reply(405, Buffer.from('{"error":"read only"}')); return }
      let p
      try { p = decodeURIComponent((req.url || '/').split('?')[0]) } catch { reply(400, Buffer.from('{"error":"invalid path"}')); return }
      if (!p.startsWith('/') || p.includes('..') || p.includes('\\') || p.includes('\0')) { reply(400, Buffer.from('{"error":"invalid path"}')); return }
      let root, name
      if (p === '/api/manifest.json' || p === '/manifest.json') { root = roots.DATA_ROOT; name = 'manifest.json' }
      else if (p === '/data.zip') { root = roots.DATA_ROOT; name = 'data.zip' }
      else if (p.startsWith('/api/')) {
        root = roots.DATA_ROOT
        name = p.slice(5)
        if (name === 'unit-items') name = 'unitItems'
        if (!name.endsWith('.json')) name += '.json'
        name = 'api/' + name
      } else if (p.startsWith('/cdn/') || p.startsWith('/art/')) { root = roots.ASSETS_ROOT; name = p.slice(1) }
      else if (p === '/release.json' || p.startsWith('/apk/')) { root = roots.OUT_ROOT; name = path.basename(p) }
      else { root = roots.DIST_ROOT; name = p === '/' ? 'index.html' : p.slice(1) }
      let candidate = path.join(root, name)
      try { candidate = await fs.realpath(candidate) } catch (e) {
        if (e.code !== 'ENOENT' || ![roots.ASSETS_ROOT, roots.DIST_ROOT].includes(root) || !candidate.endsWith('.png')) throw e
        candidate = await fs.realpath(candidate.slice(0, -4) + '.webp')
      }
      if (!candidate.startsWith(root + path.sep)) { reply(400, Buffer.from('{"error":"invalid path"}')); return }
      const body = await fs.readFile(candidate)
      reply(200, body, mime[path.extname(candidate)] || 'application/octet-stream')
    } catch (e) {
      if (!['ENOENT', 'EISDIR', 'ENOTDIR'].includes(e.code)) console.error(e)
      reply(404, Buffer.from('{"error":"resource missing"}'))
    }
  })
  return { server, roots, port }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { server, roots, port } = await createValidationServer()
  server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({ url: `http://127.0.0.1:${server.address().port}/`, roots })))
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => process.exit(0)))
}
