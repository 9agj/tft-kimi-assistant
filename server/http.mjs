import http from 'node:http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createReadStream } from 'node:fs'
import { publicGroup } from '../shared/feed-policy.mjs'

async function readPublicLineups() {
  const file = process.env.KIMI_LINEUP_FILE ?? path.join(ROOT, 'data/public-lineups.json')
  const groups = JSON.parse(await fs.readFile(file, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '[]'
    throw error
  }))
  return groups.filter(publicGroup)
}

const ROOT = process.env.KIMI_ROOT ?? '/opt/tft-kimi'
const mime = { '.json': 'application/json', '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.zip': 'application/zip', '.apk': 'application/vnd.android.package-archive' }
const server = http.createServer(async (req, res) => {
  let p = ''
  try {
    p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    if (req.method === 'OPTIONS' && p.startsWith('/api/')) {
      const requestedMethod = req.headers['access-control-request-method']
      if (requestedMethod !== 'GET' && requestedMethod !== 'HEAD') { res.writeHead(405); res.end(); return }
      const requestedHeaders = (req.headers['access-control-request-headers'] ?? '').split(',').map(header => header.trim().toLowerCase()).filter(Boolean)
      const allowedHeaders = new Set(['accept', 'cache-control', 'content-type'])
      if (requestedHeaders.some(header => !allowedHeaders.has(header))) { res.writeHead(403); res.end(); return }
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD',
        'Access-Control-Allow-Headers': 'Accept, Cache-Control, Content-Type',
        'Access-Control-Max-Age': '600',
        'Vary': 'Access-Control-Request-Method, Access-Control-Request-Headers',
      })
      res.end()
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return }
    if (p.includes('..') || p.includes('\\') || p.includes('\0')) { res.writeHead(400); res.end(); return }
    let file
    if (p === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, set: 'TFTSet19' })); return }
    if (p === '/public-lineups.json') {
      const groups = await readPublicLineups()
      res.writeHead(groups.length ? 200 : 503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff' })
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(groups))
      return
    }
    if (p === '/api/manifest.json' && process.env.KIMI_LINEUP_FILE) {
      const current = await fs.stat(path.join(ROOT, 'data/current/manifest.json')).catch(() => null)
      if (!current) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' })
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ runtime: { available: false, reason: 'NO_ELIGIBLE_SNAPSHOT' } }))
        return
      }
    }
    if (p === '/api/manifest.json') file = path.join(ROOT, 'data/current/manifest.json')
    else if (p === '/manifest.json' || p === '/data.zip') file = path.join(ROOT, 'data/current', p)
    else if (/^\/snapshots\/[0-9A-Za-z-]+\/(data\.zip|manifest\.json)$/.test(p)) {
      if (process.env.KIMI_LINEUP_FILE && await fs.readlink(path.join(ROOT, 'data/current')) !== p.slice(1, p.lastIndexOf('/'))) throw new Error('非当前快照')
      file = path.join(ROOT, 'data', p)
    }
    else if (p === '/status.json') file = path.join(ROOT, process.env.KIMI_LINEUP_FILE ? 'data/source-status.json' : 'data/scrape-status.json')
    else if (p === '/release.json') file = path.join(ROOT, 'out/release.json')
    else if (p.startsWith('/apk/')) file = path.join(ROOT, 'out', path.basename(p))
    else if (p.startsWith('/api/')) {
      const name = p.slice(5).replace(/\/unit-items$/, '/unitItems')
      file = path.join(ROOT, 'data/current/api', name === 'unit-items' ? 'unitItems.json' : /\.json$/.test(name) ? name : `${name}.json`)
    }
    else if (p.startsWith('/cdn/') || p.startsWith('/art/')) file = path.join(ROOT, 'android/assets', p)
    else file = path.join(ROOT, 'frontend/apps/react/dist', p === '/' ? 'index.html' : p)
    const stat = await fs.stat(file)
    if (!stat.isFile()) throw new Error('Not a file')
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream', 'Content-Length': stat.size,
      'Cache-Control': p.startsWith('/snapshots/') ? 'public, max-age=604800, immutable' : 'no-store',
      'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff',
    })
    if (req.method === 'HEAD') res.end()
    else createReadStream(file).pipe(res)
  } catch {
    const headers = { 'Content-Type': 'application/json' }
    if (p.startsWith('/api/')) headers['Access-Control-Allow-Origin'] = '*'
    res.writeHead(404, headers)
    res.end(JSON.stringify({ success: false, message: 'Resource not found' }))
  }
})
server.listen(Number(process.env.PORT ?? 8798), '127.0.0.1', () => console.log('tft-kimi read-only data server listening'))
