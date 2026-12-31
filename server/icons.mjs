import sharp from 'sharp'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { concurrent, requireData as check, sha256 } from './shared.mjs'

export async function prepareIcons(catalog, set, get, root) {
  check(Number.isSafeInteger(set) && set > 0, '图标赛季无效')
  const allowed = new Map([
    ['c-tft-api.op.gg', `/img/set/${set}/`],
    ['tft-api.op.gg', '/api/v3/meta/augment-icons/'],
    ['game.gtimg.cn', '/images/lol/act/img/tft/']
  ])
  const groups = new Map()
  const ids = new Set()
  for (const table of ['champions','items','traits','augments']) {
    for (const row of catalog[table]) {
      check(!ids.has(row.id), '图标实体编号重复')
      ids.add(row.id)
      const url = new URL(catalog.icons.get(row.id))
      const prefix = allowed.get(url.hostname)
      check(prefix && url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        url.pathname.startsWith(prefix) && !url.hash && !/pbe|_latest|%2f|%5c/i.test(url.href), `图标来源异常：${row.name}`)
      if (!groups.has(url.href)) groups.set(url.href, [])
      groups.get(url.href).push(row)
    }
  }
  const files = new Map(), bindings = new Map(), errors = []
  await mkdir(join(root,'icons'), {recursive:true})
  await concurrent([...groups], 5, async ([url,rows]) => {
    try {
      const raw = await get(url, {redirect:'error'})
      check(Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= 4194304, '文件大小异常')
      const image = sharp(raw, {limitInputPixels:4194304, failOn:'warning'})
      const info = await image.metadata()
      check(['png','jpeg','webp','svg'].includes(info.format) && (info.pages ?? 1) === 1 && info.width > 0 && info.height > 0, '图片格式异常')
      const png = await image.resize(96,96,{fit:'contain',background:'#00000000'}).toColourspace('srgb').ensureAlpha().png().toBuffer()
      const {channels} = await sharp(png).stats()
      check(channels.length === 4 && channels[3].max > 0 && channels.some(c => c.max > c.min), '空白图片')
      const digest = sha256(png), path = `icons/${digest}.png`
      if (!files.has(path)) {
        files.set(path,{path,sha256:digest,size:png.length})
        await writeFile(join(root,path),png)
      }
      for (const row of rows) bindings.set(row,path)
    } catch (e) {
      errors.push(`${rows.map(r=>r.name).join('、')}：${e.cause?.code ?? e.message}`)
    }
  })
  if (errors.length) throw new AggregateError(errors, `有${errors.length}组图标未通过校验：${errors.slice(0,8).join('；')}`)
  check(bindings.size === ids.size, '图标未覆盖全部实体')
  for (const [row,path] of bindings) row.icon = path
  return [...files.values()].sort((a,b)=>a.path.localeCompare(b.path))
}
