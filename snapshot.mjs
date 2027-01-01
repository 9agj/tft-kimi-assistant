import assert from 'node:assert/strict'
import { mkdir, writeFile, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { hash, reader, sourceURL } from './source.mjs'

export function imageURL(raw, set) {
  const u = sourceURL(raw)
  assert(['cdn.metatft.com','tft-api.op.gg','c-tft-api.op.gg'].includes(u.hostname),'非双榜图片')
  if (u.hostname === 'c-tft-api.op.gg') assert(u.pathname.startsWith(`/img/set/${set}/`),'图片赛季冲突')
  return u.href
}

export async function attachImages(rows, icons, set, dir, get, renderIcon) {
  const groups = new Map(), files = new Map(), images = []
  for (const row of rows) {
    const url = imageURL(icons.get(row.id),set)
    if (!groups.has(url)) groups.set(url,[])
    groups.get(url).push(row)
  }
  const pending = groups.entries()
  let failure
  async function worker() {
    for (const [url,group] of pending) {
      if (failure) return
      try {
        const bytes = await get(url)
        assert(bytes.length <= 4194304,'图片超过上限')
        const rawSha256 = hash(bytes)
        const png = await renderIcon(bytes)
        assert(Buffer.isBuffer(png) && png.length >= 33 && png.subarray(0,8).toString('hex') === '89504e470d0a1a0a','图片解码失败')
        const sha256 = hash(png), path = `icons/${sha256}.png`
        if (!files.has(path)) {
          files.set(path,{path,sha256,size:png.length})
          await writeFile(join(dir,path),png,{flag:'wx'})
        }
        for (const row of group) {
          row.icon = path
          images.push({id:row.id,url,rawSha256,path})
        }
      } catch (e) { failure = new Error(`无法处理${group[0].name}图片`,{cause:e}); return }
    }
  }
  await Promise.all(Array.from({length:4},worker))
  if (failure) throw failure
  assert.equal(images.length,rows.length)
  return {images:images.sort((a,b)=>a.id.localeCompare(b.id)),files:[...files.values()].sort((a,b)=>a.path.localeCompare(b.path))}
}

async function main(output) {
  const { collect } = await import('./feeds/index.mjs')
  const { buildCatalog, renderIcon } = await import('./lexicon/index.mjs')
  const inputs = [], get = reader(inputs)
  await mkdir(output)
  const dir = join(output,'pending')
  await mkdir(join(dir,'icons'),{recursive:true})
  const { set,patch,catalog,comps,evidence:feeds } = await collect({get,buildCatalog})
  assert(Number.isSafeInteger(set) && set>0 && new RegExp(`^${set}\\.[1-9]\\d*[a-z]?$`).test(patch))
  const { icons,evidence:lexicon } = catalog
  const tables = {champions:[],traits:[],items:[],augments:[],comps}
  for (const source of ['meta','op']) {
    const site = catalog[source]
    const ids = new Map()
    for (const table of ['champions','traits','items','augments']) {
      assert(Array.isArray(site[table]) && (site[table].length || (source==='meta' && table==='augments')), '站内图鉴缺失：'+table)
      ids.set(table,new Set(site[table].map(row=>row.id)))
      for (const row of site[table]) {
        assert(row.source===undefined || row.source===source,'图鉴来源冲突')
        assert(!/名称未核实/.test(row.name),'存在未完成的中文映射：'+table)
        const host=new URL(imageURL(icons.get(row.id),set)).hostname
        assert((host==='cdn.metatft.com')===(source==='meta'),'图标与实体不同站')
        tables[table].push({...row,source})
      }
    }
    const local=comps.filter(c=>c.source===source)
    ids.set('comps',new Set(local.map(c=>c.id)))
    function refs(table,keys) {
      assert(keys.every(key=>ids.get(table).has(key)),`${source} 存在跨站或未知引用：${table}`)
    }
    for (const c of local) {
      refs('champions',[...c.units,...c.stars,...c.positions.map(p=>p.unit),...c.builds.map(b=>b.unit),...[...c.early,...c.late].flatMap(o=>o.units)])
      refs('traits',c.traits)
      refs('items',c.builds.flatMap(b=>b.items))
      refs('comps',c.counters.map(r=>r.id))
    }
    for (const hero of site.champions) {
      refs('traits',hero.traits)
      refs('items',hero.builds.flatMap(b=>b.items))
    }
    for (const item of site.items) {
      refs('items',item.components)
      if (item.trait) refs('traits',[item.trait])
    }
  }
  const { champions,traits,items,augments } = tables
  const counts = Object.fromEntries(Object.entries(tables).map(([k,v])=>[k,v.length]))
  for (const key of ['meta','op']) counts[key] = comps.filter(c=>c.source===key).length
  assert(counts.meta && counts.op && counts.meta+counts.op===counts.comps && feeds && lexicon,'来源证据缺失')
  const rows = [...champions,...traits,...items,...augments]
  assert.equal(new Set(rows.map(r=>r.id)).size,rows.length)
  const {images,files} = await attachImages(rows,icons,set,dir,get,renderIcon)
  counts.icons = files.length
  const head = {schema:5,set,patch,generatedAt:new Date().toISOString()}
  const snapshot = Buffer.from(JSON.stringify({...head,...tables}))
  const digest = hash(snapshot)
  files.unshift({path:'snapshot.json',sha256:digest,size:snapshot.length})
  const proof = join(output,'evidence.json')
  await writeFile(proof,JSON.stringify({...head,digest,counts,inputs,images,feeds,lexicon}),{flag:'wx',mode:0o600})
  await writeFile(join(dir,'snapshot.json'),snapshot,{flag:'wx'})
  await writeFile(join(dir,'manifest.json'),JSON.stringify({...head,files}),{flag:'wx'})
  execFileSync(process.execPath,[join(import.meta.dirname,'qa/check.mjs'),dir,proof],{stdio:'inherit',timeout:120000})
  await rename(dir,join(output,'bundle'))
  console.log(JSON.stringify({...head,counts,digest}))
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  assert(process.argv.length===3,'指定一个尚不存在的输出目录')
  await main(resolve(process.argv[2]))
}
