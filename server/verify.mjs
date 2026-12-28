import { createHash } from 'node:crypto'
import { constants, lstat, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { crc32, inflateSync } from 'node:zlib'
import { check, header, iconPath, shape, tables, validateSnapshot } from './schema.mjs'

export const MiB = 1024 ** 2
export const hash = data => createHash('sha256').update(data).digest('hex')
export const decode = data => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data))

// Adam7 各轮的起点和采样步长；空轮没有滤波字节。
const adam7 = [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]
export function png(data) {
  check(data.length <= MiB && data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', 'PNG')
  const blocks = []
  const filters = []
  let expected = 0, height, end = false, palette = false, indexed = false
  for (let i = 8; i < data.length;) {
    const size = data.readUInt32BE(i), start = i + 8, next = start + size
    const kind = data.toString('latin1', i + 4, start)
    check(!end && next + 4 <= data.length && crc32(data.subarray(i + 4, next)) === data.readUInt32BE(next), 'PNG_CRC')
    if (i === 8) {
      check(kind === 'IHDR' && size === 13, 'PNG_IHDR')
      const width = data.readUInt32BE(start), depth = data[start+8], type = data[start+9]
      height = data.readUInt32BE(start+4)
      indexed = type === 3
      const channels = [1, 0, 3, 1, 2, 0, 4][type]
      check(width && height && width <= 1024 && height <= 1024 && channels &&
        (type === 0 ? [1,2,4,8,16] : indexed ? [1,2,4,8] : [8,16]).includes(depth) && data.readUInt16BE(start+10) === 0 && data[start+12] <= 1, 'PNG_DIMENSIONS')
      for (const [x,y,dx,dy] of data[start+12] ? adam7 : [[0,0,1,1]]) {
        if (x >= width) continue
        const stride = 1 + Math.ceil(Math.ceil((width-x)/dx) * depth * channels / 8)
        for (let row = y; row < height; row += dy) {
          filters.push(expected)
          expected += stride
        }
      }
    } else if (kind === 'IDAT') blocks.push(data.subarray(start, next))
    else if (kind === 'IEND') end = size === 0
    else if (kind === 'PLTE') palette = size > 0 && size <= 768 && size % 3 === 0
    else check(/^[a-z][A-Za-z]{3}$/.test(kind), 'PNG_CHUNK')
    i = next + 4
  }
  check(end && blocks.length && (!indexed || palette), 'PNG_INCOMPLETE')
  const raw = inflateSync(Buffer.concat(blocks), { maxOutputLength: expected })
  check(raw.length === expected, 'PNG_SIZE')
  for (const offset of filters) check(raw[offset] <= 4, 'PNG_FILTER')
}

async function read(file, limit) {
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const st = await fd.stat()
    check(st.isFile() && st.nlink === 1 && st.size > 0 && st.size <= limit, 'FILE')
    const data = await fd.readFile()
    check(data.length === st.size, 'SIZE')
    return data
  } finally { await fd.close() }
}
export async function checkedFile(root, entry) {
  if (entry.path !== 'snapshot.json') check((await lstat(join(root, 'icons'))).isDirectory(), 'ICONS')
  const data = await read(join(root, entry.path), entry.bytes)
  check(data.length === entry.bytes && hash(data) === entry.sha256, 'DIGEST')
  return data
}
export async function verify(root) {
  check((await lstat(root)).isDirectory() && (await lstat(join(root, 'icons'))).isDirectory(), 'DIRECTORY')
  const files = await readdir(root)
  check(files.length === 3 && files.every(f => ['icons', 'manifest.json', 'snapshot.json'].includes(f)), 'EXTRA_FILES')
  const bytes = await read(join(root, 'manifest.json'), MiB)
  const manifest = decode(bytes)
  header(manifest, ['files'])
  check(Array.isArray(manifest.files) && manifest.files.length >= 2 && manifest.files.length <= 4096, 'FILE_COUNT')
  const entries = new Map()
  let total = 0
  for (const entry of manifest.files) {
    shape(entry, ['path', 'bytes', 'sha256'])
    const snapshot = entry.path === 'snapshot.json'
    check(typeof entry.path === 'string' && (snapshot || (iconPath.test(entry.path) && entry.path === `icons/${entry.sha256}.png`)) && !entries.has(entry.path), 'PATH')
    check(typeof entry.sha256 === 'string' && /^[a-f0-9]{64}$/.test(entry.sha256) && Number.isSafeInteger(entry.bytes) && entry.bytes > 0 && entry.bytes <= (snapshot ? 32 : 1) * MiB, 'FILE_FACT')
    total += entry.bytes
    entries.set(entry.path, entry)
  }
  check(total <= 256 * MiB && entries.has('snapshot.json'), 'PACKAGE')
  const snapshot = validateSnapshot(decode(await checkedFile(root, entries.get('snapshot.json'))))
  check(snapshot.generatedAt === manifest.generatedAt && snapshot.set === manifest.set && snapshot.patch === manifest.patch, 'MIXED_METADATA')
  const icons = new Set(tables.flatMap(key => snapshot[key].map(row => row.icon)))
  check(icons.size + 1 === entries.size && (await readdir(join(root, 'icons'))).length === icons.size, 'ICON_COUNT')
  for (const icon of icons) {
    check(entries.has(icon), 'MISSING_ICON')
    png(await checkedFile(root, entries.get(icon)))
  }
  return { bytes, entries }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    check(process.argv.length === 3, 'USAGE')
    const { entries } = await verify(process.argv[2])
    console.log('verified', entries.size)
  } catch (err) {
    console.error('Rejected:', /^[A-Z_]+$/.test(err.message) ? err.message : 'INVALID_PACKAGE')
    process.exitCode = 1
  }
}
