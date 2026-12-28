import { check, header, iconPath, shape, tables, validateSnapshot } from '../../server/schema.mjs'

const MiB = 1024 ** 2
const parse = (bytes) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
const digest = async (bytes) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')

export function entries(manifest) {
  header(manifest, ['files'])
  const { files } = manifest
  check(Array.isArray(files) && files.length >= 2 && files.length <= 4096, 'COUNT')
  const map = new Map()
  let total = 0
  for (const file of files) {
    shape(file, ['path', 'bytes', 'sha256'])
    const { path, bytes, sha256 } = file
    const data = path === 'snapshot.json'
    check(typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256), 'HASH')
    check(
      !map.has(path) &&
        (data || (typeof path === 'string' && iconPath.test(path) && path === `icons/${sha256}.png`)),
      'PATH',
    )
    check(Number.isSafeInteger(bytes) && bytes > 0 && bytes <= (data ? 32 : 1) * MiB, 'SIZE')
    total += bytes
    map.set(path, file)
  }
  check(map.has('snapshot.json') && total <= 256 * MiB, 'TOTAL')
  return map
}

function storage(bundle, signal) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('kimi-live-v2', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('verified')
    open.onerror = open.onblocked = reject
    open.onsuccess = () => {
      const db = open.result
      if (signal.aborted) {
        db.close()
        reject()
        return
      }
      const tx = db.transaction('verified', bundle ? 'readwrite' : 'readonly')
      const abort = () => tx.abort()
      signal.addEventListener('abort', abort, { once: true })
      const store = tx.objectStore('verified')
      const req = store.get('active')
      let retained
      req.onsuccess = () => {
        const previous = req.result
        // Serialize comparisons across tabs in this read/write transaction.
        // Derive time from the stored manifest, not an unverified index field.
        let time
        try { time = parse(previous?.bundle.get('manifest.json')).generatedAt } catch { /* no usable record */ }
        if (!bundle || time >= bundle.time) retained = previous
        else store.put(bundle, 'active')
      }
      tx.oncomplete = () => {
        signal.removeEventListener('abort', abort)
        resolve(retained)
      }
      tx.onabort = () => {
        signal.removeEventListener('abort', abort)
        reject()
      }
      db.close()
    }
  })
}

async function read(path, signal, file, cache) {
  let bytes
  if (cache) bytes = cache.get(path)
  else {
    const response = await fetch(`./data/${path}`, {
      signal,
      cache: 'no-store',
      redirect: 'error',
      credentials: 'omit',
    })
    check(response.ok, 'READ')
    bytes = await response.arrayBuffer()
  }
  if (file) check(bytes.byteLength === file.bytes && (await digest(bytes)) === file.sha256, 'DIGEST')
  else check(bytes.byteLength <= MiB, 'MANIFEST_SIZE')
  return bytes
}

// Native owns the persistent cache. Keep an immutable generation in memory, including
// its images, so a concurrent sync cannot mix a previous board with a new icon.
export async function load(signal, cache) {
  const raw = await read('manifest.json', signal, null, cache)
  const manifest = parse(raw)
  const map = entries(manifest)
  const file = map.get('snapshot.json')
  const body = await read(file.path, signal, file, cache)
  const bundle = new Map([
    ['manifest.json', raw],
    [file.path, body],
  ])
  const data = validateSnapshot(parse(body))
  for (const key of ['schema', 'source', 'channel', 'set', 'patch', 'generatedAt'])
    check(manifest[key] === data[key], 'MISMATCH')
  const paths = new Set(tables.flatMap((table) => data[table].map((row) => row.icon)))
  check(paths.size === map.size - 1 && [...paths].every((path) => map.has(path)), 'ICONS')
  const blobs = new Map()
  const queue = paths.values()
  async function worker() {
    for (const path of queue) {
      const image = await read(path, signal, map.get(path), cache)
      bundle.set(path, image)
      const bytes = new Uint8Array(image)
      check(
        [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => v === bytes[i]),
        'PNG',
      )
      const blob = new Blob([image], { type: 'image/png' })
      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(blob)
        bitmap.close()
      }
      blobs.set(path, blob)
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  if (!cache)
    check((await digest(raw)) === (await digest(await read('manifest.json', signal))), 'CHANGED')
  return { data, blobs, key: file.sha256, bundle }
}

export function reader(publish, fail) {
  let current, activeKey, activeTime = ''
  return async function refresh() {
    current?.abort()
    const request = (current = new AbortController())
    const timer = setTimeout(() => request.abort(), 60000)
    const web = !globalThis.Kimi
    try {
      let next = await load(request.signal)
      if (request !== current) return
      if (web) {
        const time = next.data.generatedAt
        const candidate = time < activeTime || (time === activeTime && next.key !== activeKey)
          ? null : { time, bundle: next.bundle }
        const prior = await storage(candidate, request.signal).catch(() => { next.volatile = true })
        if (prior?.bundle instanceof Map) {
          try {
            const verified = await load(request.signal, prior.bundle)
            if (verified.data.generatedAt > time) next = { ...verified, notice: '收到较旧数据，继续使用已核验的较新版本' }
            else if (verified.data.generatedAt === time && verified.key !== next.key)
              next = { ...verified, notice: '同一时间的数据摘要冲突，已保留原版本' }
          } catch { next.volatile = true }
        }
        check(next.data.generatedAt >= activeTime, 'STALE')
        check(next.data.generatedAt !== activeTime || next.key === activeKey, 'CONFLICT')
      }
      if (current !== request) return
      check(!request.signal.aborted, 'TIMEOUT')
      activeTime = next.data.generatedAt
      activeKey = next.key
      publish(next)
    } catch (error) {
      request.abort()
      if (request !== current) return
      if (web && !activeTime) {
        const recovery = (current = new AbortController())
        try {
          const cached = await storage(null, recovery.signal)
          check(cached?.bundle instanceof Map, 'EMPTY')
          const next = await load(recovery.signal, cached.bundle)
          if (recovery === current) {
            activeTime = next.data.generatedAt
            activeKey = next.key
            publish({ ...next, cached: true })
          }
          return
        } catch {
          if (recovery !== current) return
        }
      }
      fail(error?.message)
    } finally {
      clearTimeout(timer)
    }
  }
}
