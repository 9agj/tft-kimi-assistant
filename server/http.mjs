import { createServer } from 'node:http'
import { readlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkedFile, verify } from './verify.mjs'
import { check } from './schema.mjs'

export function reader(dir) {
  check(dir && isAbsolute(dir), 'KIMI_DATA_DIR')
  // Published directories are immutable. Share one verification per atomic switch,
  // then bind each file read to the already validated digest, never a mutable URL.
  let active
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    const match = /^\/data\/(manifest\.json|snapshot\.json|icons\/[a-f0-9]{64}\.png)$/.exec(req.url)
    if (!match) return res.writeHead(404).end()
    const file = match[1]
    try {
      const release = await readlink(join(dir, 'current'))
      check(/^release-[A-Za-z0-9]{12}$/.test(release), 'CURRENT')
      const root = join(dir, release)
      if (active?.root !== root) active = { root, validation: verify(root) }
      const { bytes, entries } = await active.validation
      if (file !== 'manifest.json' && !entries.has(file)) return res.writeHead(404).end()
      const data = file === 'manifest.json' ? bytes : await checkedFile(root, entries.get(file))
      res.writeHead(200, { 'Content-Type': file.endsWith('.png') ? 'image/png' : 'application/json; charset=utf-8', 'Content-Length': data.length })
      res.end(req.method === 'HEAD' ? undefined : data)
    } catch {
      active = undefined
      res.writeHead(503).end()
    }
  })
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 8787)
  check(Number.isInteger(port) && port > 0 && port <= 65535, 'PORT')
  reader(process.env.KIMI_DATA_DIR).listen(port, process.env.HOST || '127.0.0.1')
}
