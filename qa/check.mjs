// node qa/check.mjs 数据根 [采集证据.json]；不依赖页面、采集器或安卓代码。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, lstatSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import sharp from 'sharp'

export const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const parse = bytes => JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes))
const numeric = x => typeof x === 'string' && /^\d+$/.test(x)
const whole = (x,max=Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(x) && x>0 && x<=max
const iconPath = /^icons\/[a-f0-9]{64}\.png$/
const tables = {
  champions: 'icon cost special ability traits builds',
  traits: 'icon description thresholds',
  items: 'icon description category components',
  augments: 'icon description rarity stages grade',
  comps: 'source grade units traits stats positions distributions builds early late counters trends stars tips code'
}
const options = {champions:'stats',items:'stats trait users'}
const metaFields={champions:'icon cost traits builds',items:'icon components',traits:'icon thresholds'}
export function siteData(data,source){
  return Object.fromEntries(Object.keys(tables).map(t=>[t,data[t].filter(r=>r.source===source)]))
}
const scope = 'schema set patch generatedAt'
const keys = str => str.split(' ').filter(Boolean)
function shape(at,obj,required,optional='') {
  assert(obj && typeof obj==='object' && !Array.isArray(obj), at)
  const allowed = keys(required+' '+optional)
  for(const k of keys(required)) assert(Object.hasOwn(obj,k),`${at}.${k} 缺字段`)
  for(const k of Object.keys(obj)) assert(allowed.includes(k) && obj[k]!=null,`${at}.${k} 未审字段或空值`)
}
function rows(at,value,min=0) {
  assert(Array.isArray(value) && value.length>=min, `${at} 不足 ${min} 条`)
  return value
}
export function chinese(at,s,requireHan=true) {
  assert.equal(typeof s,'string',at)
  const v=s.normalize('NFKC').trim()
  const bad=/[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Cf}<>_@�]|\d{14}|\?\?|\{\{|\}\}|测试服|体验服|模拟数据|示例数据|未命名|待翻译|占位符|待补充|敬请期待|未知(?:英雄|羁绊|强化|阵容|装备)/u
  assert(v && (!requireHan || /\p{Script=Han}/u.test(v)) && !bad.test(v),`${at}: ${v.slice(0,120)}`)
}
function sample(at,x) {
  assert(whole(x.count) && Number.isFinite(x.avg) && x.avg>=1 && x.avg<=8, `${at} 样本或平均名次`)
}
function stats(at,x,comp) {
  shape(at,x,'count avg win top4'+(comp?' pick':''))
  sample(at,x)
  for(const k of comp?['win','top4','pick']:['win','top4']) assert(Number.isFinite(x[k]) && x[k]>=0 && x[k]<=1,`${at}.${k} 概率单位`)
  assert(x.win<=x.top4 && (!comp || x.pick>0),`${at} 概率关系`)
}
export function snapshot(d) {
  shape('快照',d,scope+' '+Object.keys(tables).join(' '))
  assert(d.schema===5 && d.set===19 && d.patch==='19.2b','非指定赛季正式版')
  assert(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(d.generatedAt) && Number.isFinite(Date.parse(d.generatedAt)), '采集时间')
  const ids={},icons=new Set(),sizes={},owners=new Map()
  for(const [table,fields] of Object.entries(tables)) {
    const set=ids[table]=new Set()
    const floor={champions:80,traits:30,items:120,augments:250,comps:40}[table]
    for(const [i,r] of rows(table,d[table],floor).entries()) {
      const at=`${table}[${i}]`
      assert(['meta','op'].includes(r.source),`${at} 来源`)
      shape(at,r,'id name source '+(r.source==='meta'?metaFields[table]??fields:fields),options[table])
      assert(numeric(r.id) && !owners.has(r.id),`${at} 无效或重复标识`)
      owners.set(r.id,r.source);set.add(r.id)
      if(table!=='comps') {
        assert(iconPath.test(r.icon),`${at} 图标`)
        icons.add(r.icon)
      }
      for(const k of ['name','category','ability','description','rarity','tips']) if(k in r && !(k==='tips' && !r[k])) chinese(at+'.'+k,r[k])
      if('grade' in r) assert(['OP','S','A','B','C','D','未评级',''].includes(r.grade),at+' 非原站评级')
      if('stats' in r) stats(at+'.stats',r.stats,table==='comps')
    }
    sizes[table]=set.size
  }
  for(const table of ['items','champions']) for(const site of ['meta','op']) {
    assert(d[table].some(r=>r.source===site && r.stats),`${site}.${table} 统计全空`)
  }
  for(const table of Object.keys(tables)) for(const [i,r] of d[table].entries()) {
    const at=`${table}[${i}] ${r.name}`
    function refs(t,values,min=0) {
      for(const id of rows(at,values,min)) assert(ids[t].has(id)&&owners.get(id)===r.source,`${at} 跨站或缺失 ${t}:${id}`)
    }
    if(table==='items') {
      refs('items',r.components)
      if('users' in r) refs('champions',r.users)
      assert([0,2].includes(r.components.length) && !r.components.includes(r.id),`${at} 配方`)
      if('trait' in r) refs('traits',[r.trait])
    }
    if(table==='traits') rows(at,r.thresholds).forEach((n,j,a)=>assert(whole(n) && (!j||n>a[j-1]),`${at} 档位`))
    if(table==='augments') {
      assert(['白银','黄金','棱彩'].includes(r.rarity),at)
      assert.deepEqual(r.stages,[],`${at} 无阶段证据`)
    }
    if(table==='champions') {
      refs('traits',r.traits)
      if(r.source==='op') assert(whole(r.cost+1,11) && typeof r.special==='boolean',`${at} 费用/特殊`)
    }
    const comp=table==='comps'
    if(comp||table==='champions') for(const b of rows(at,r.builds)) {
      shape(at,b,comp?'unit items':'items count avg','count avg')
      refs('items',b.items,1)
      assert(b.items.length<=3 && (!comp||r.units.includes(b.unit)),`${at} 出装归属`)
      if('count' in b||'avg' in b) sample(at,b)
    }
    if(!comp) continue
    assert(['meta','op'].includes(r.source),`${at} 来源`)
    assert(typeof r.code==='string' && (!r.code||/^02[0-9a-fA-F]{30}TFTSet19$/.test(r.code)),`${at} 阵容码`)
    refs('champions',r.units,1); refs('traits',r.traits); refs('champions',r.stars)
    assert(r.stars.every(id=>r.units.includes(id)),`${at} 追星不属本阵`)
    if(r.source==='meta') assert(!r.code && r.grade==='未评级',`${at} 推演评级或代码`)
    for(const dist of rows(at,r.distributions)) {
      shape(at,dist,'unit cells')
      assert(r.source==='meta' && r.units.includes(dist.unit),`${at} 非本站频次`)
      const seen=new Set()
      for(const cell of rows(at,dist.cells,1)) {
        shape(at,cell,'rawCell count')
        assert(whole(cell.rawCell,28)&&whole(cell.count)&&!seen.has(cell.rawCell),`${at} 频次异常`)
        seen.add(cell.rawCell)
      }
    }
    const cells=new Set()
    for(const p of rows(at,r.positions)) {
      shape(at,p,'unit cell items')
      refs('champions',[p.unit]);refs('items',p.items)
      assert(p.items.length<=3 && r.source==='op',`${at} 未披露成盘或装备超量`)
      assert(whole(p.cell,28) && !cells.has(p.cell),`${at} 站位重叠或越界`)
      cells.add(p.cell)
    }
    if(cells.size) assert.deepEqual(r.positions.map(p=>p.unit).sort(),r.units.toSorted(),`${at} 站位与名单不一致`)
    for(const phase of ['early','late']) for(const plan of rows(at,r[phase])) {
      shape(at,plan,'level units','count avg')
      refs('champions',plan.units,1)
      assert(whole(plan.level,12),`${at} 等级`)
      if('count' in plan||'avg' in plan) sample(at,plan)
    }
    const seen=new Set()
    for(const c of rows(at,r.counters)) {
      shape(at,c,'id delta')
      assert(numeric(c.id) && c.id!==r.id && !seen.has(c.id) && Number.isFinite(c.delta),`${at} 克制关系`)
      refs('comps',[c.id]); seen.add(c.id)
    }
    const periods=new Set()
    for(const t of rows(at,r.trends)) {
      const daily=r.source==='meta'
      shape(at,t,daily?'day count avg':'window count avg')
      sample(at,t)
      const key=daily?t.day:t.window
      assert(!periods.has(key) && (daily?/^\d{4}-\d\d-\d\d$/.test(key)&&new Date(key).toISOString().startsWith(key):[24,48,72].includes(key)),`${at} 日序/窗口`)
      periods.add(key)
    }
  }
  for(const source of ['meta','op']) {
    const list=d.comps.filter(c=>c.source===source)
    sizes[source]=list.length
    assert(list.length>=15 && (source==='meta'||list.some(c=>c.positions.length)) && list.some(c=>c.trends.length),`${source} 榜单残缺`)
    const total=Math.round(list[0].stats.count/list[0].stats.pick)
    assert(whole(total)&&list.every(c=>Math.abs(c.stats.pick-c.stats.count/total)<1e-10),`${source} 登场率分母不一致`)
  }
  return {icons,sizes}
}
export function evidence(d,e) {
  assert(e.queue===1100 && e.set===d.set && e.patch===d.patch,'非指定正式排位证据')
  for(const source of ['meta','op']) {
    const {first,last}=e[source]
    const selected=d.comps.filter(c=>c.source===source)
    assert(whole(last.total),`${source} 尾次滚动分母缺失`)
    for(const k of ['set','patch','rows',...(source==='meta'?['cluster','fingerprint']:['runId','artifactVersion'])]) {
      assert(first[k]!=null && first[k]!=='' && first[k]===last[k],`${source}.${k} 首尾不一致或缺失`)
    }
    assert(first.set===d.set && first.patch===d.patch && first.rows===selected.length && whole(first.total),`${source} 版本/总数`)
    for(const c of selected) assert(Math.abs(c.stats.pick-c.stats.count/first.total)<1e-10,`${source} ${c.name} 分母与证据不符`)
    assert.equal(e[source].counts.comps,selected.length)
    for(const key of ['positions','code','early','late','trends','counters','builds']) {
      assert.equal(e[source].counts[key],selected.filter(c=>c[key].length).length,`${source}.${key} 覆盖数`)
    }
    for(const gap of e[source].gaps) assert(selected.some(c=>c.id===gap.id),'证据缺口归属不符')
  }
  const windows=new Set()
  for(const v of rows('窗口',e.op.windows,1)) {
    assert([24,48,72].includes(v.window) && whole(v.total) && v.updatedAt && !windows.has(v.window),'全球榜窗口证据')
    windows.add(v.window)
  }
  for(const c of d.comps.filter(c=>c.source==='op')) for(const t of c.trends) assert(windows.has(t.window),'无对应窗口证据')
}
export async function verify(root,file) {
  const read=path=>{const p=join(root,path);assert(lstatSync(p).isFile(),path);return readFileSync(p)}
  const m=parse(read('manifest.json')), bytes=read('snapshot.json'), d=parse(bytes)
  shape('清单',m,scope+' files')
  for(const key of keys(scope)) assert.equal(m[key],d[key],`清单 ${key}`)
  const {icons,sizes}=snapshot(d)
  if(file) {
    const e=parse(readFileSync(file))
    for(const k of keys(scope)) assert.equal(e[k],d[k],`外部证据 ${k}`)
    assert.equal(e.digest,digest(bytes),'快照与采集证据摘要不匹配')
    assert.deepEqual(e.counts,{...sizes,icons:icons.size},'证据行数')
    const domains=new Set()
    for(const input of rows('采集记录',e.inputs,4)) {
      const url=new URL(input.url)
      assert(url.protocol==='https:' && !url.username && !url.password && !url.port && !url.hash &&
        ['cdn.metatft.com','op.gg','c-tft-api.op.gg','tft-api.op.gg','api-hc.metatft.com','www.metatft.com','metatft.com'].includes(url.hostname) &&
        !/pbe|_latest|token|secret|password|api_key/i.test(decodeURIComponent(url.href)), '输入来源未授权')
      assert(whole(input.size) && /^[0-9a-f]{64}$/.test(input.sha256) && Number.isFinite(Date.parse(input.at)), '采集输入缺证据')
      domains.add(url.hostname)
    }
    for(const host of ['op.gg','api-hc.metatft.com']) assert(domains.has(host),`缺少 ${host} 证据`)
    assert(e.lexicon && Object.keys(e.lexicon).length,'缺少图鉴证据')
    const entities=new Map()
    for(const table of ['champions','traits','items','augments']) for(const row of d[table]) {
      const record=e.lexicon[row.source].records[row.id]
      const host=row.source==='meta'?'api-hc.metatft.com':'op.gg'
      assert(record?.table===table && record.rawId && Number.isInteger(record.index) && record.index>=0,'缺少实体证据 '+row.id)
      for(const field of [record,record.statsSource,record.nameSource].filter(Boolean)) {
        assert(new URL(field.url).hostname===host && e.inputs.some(x=>x.url===field.url && (!field.sha256||x.sha256===field.sha256)),`实体跨站或缺原件 ${row.id}`)
      }
      entities.set(row.id,row)
    }
    const inputs=new Set(e.inputs.map(x=>x.url+' '+x.sha256))
    for(const img of rows('图像证据',e.images??e.lexicon.images,entities.size)) {
      const url=new URL(img.url)
      assert(['cdn.metatft.com','c-tft-api.op.gg','tft-api.op.gg'].includes(url.hostname) && inputs.has(img.url+' '+img.rawSha256),`图像无正式原件 ${img.id}`)
      const entity=entities.get(img.id)
      assert(entity?.icon===img.path && (entity.source==='meta')===(url.hostname==='cdn.metatft.com'),`图像跨站或关联错误 ${img.id}`)
      entities.delete(img.id)
    }
    assert(!entities.size,'图像证据未全覆盖')
    evidence(d,e.feeds)
    const boards=new Map(e.feeds.boards.map(b=>[b.id,b]))
    assert(boards.size===d.comps.length && e.feeds.boards.length===boards.size,'棋盘证据不全或重复')
    for(const source of ['meta','op']) {
      const raw=id=>e.lexicon[source].records[id].rawId
      const site=siteData(d,source)
      for(const [i,c] of site.comps.entries()) {
        const r=e.feeds[source].records[c.id],b=boards.get(c.id)
        for(const ref of [r,r.board,b]) {
          assert(new URL(ref.url).hostname===(source==='op'?'op.gg':'api-hc.metatft.com') && inputs.has(ref.url+' '+ref.sha256),'缺少本站阵容原件 '+c.id)
        }
        assert(r.index===i && b.source===source && r.url===b.url && r.sha256===b.sha256,'榜序或棋盘归属 '+c.id)
        assert.deepEqual(c.units.map(raw),r.rawUnits.map(u=>u.key),'阵容名单原序 '+c.id)
        assert.deepEqual(c.distributions,b.distributions,'单棋子频次 '+c.id)
        assert.equal(b.orientation,c.positions.length?'front_to_back':'unavailable')
        assert.deepEqual(c.positions,b.positions.map(({unit,cell,items})=>({unit,cell,items})))
        for(const p of b.positions) {
          assert(p.rawCell+1===p.cell && p.rawUnit===raw(p.unit),'方向或棋子不匹配 '+c.id)
          assert.deepEqual(p.items.map(raw),p.rawItems,'棋盘装备不符 '+c.id)
        }
        const s=r.rawStats
        if(source==='op') {
          assert(c.grade===r.grade && c.grade===s.tier && c.code===r.code,'榜级或阵容码不匹配 '+c.id)
          assert.deepEqual(c.builds.map(x=>({key:raw(x.unit),items:x.items.map(raw)})),r.rawUnits.filter(x=>x.items.length))
          assert.deepEqual(c.stats,{count:s.count,avg:s.avgPlacement,top4:s.top4Rate,win:s.winRate,pick:s.pickRate})
        } else assert.deepEqual(c.stats,s)
      }
    }
  }
  assert(lstatSync(join(root,'icons')).isDirectory(),'图标目录')
  assert.deepEqual(new Set(readdirSync(join(root,'icons')).map(name=>'icons/'+name)),icons,'实存图标不等于引用集合')
  const pending=new Set(['snapshot.json',...icons])
  for(const item of rows('清单',m.files,1)) {
    shape('清单项',item,'path size sha256')
    const p=item.path
    assert(pending.delete(p),`重复或多余条目 ${p}`)
    const raw=p==='snapshot.json'?bytes:read(p)
    assert(raw.length===item.size && digest(raw)===item.sha256,`字节校验 ${p}`)
    if(p==='snapshot.json') continue
    assert.equal(p,`icons/${item.sha256}.png`)
    const image=sharp(raw,{failOn:'warning',limitInputPixels:4096*4096})
    const meta=await image.metadata()
    assert(meta.format==='png' && Math.min(meta.width,meta.height)>=16,p)
    const decoded=await image.ensureAlpha().raw().toBuffer()
    assert(decoded.some((v,i)=>i%4===3 && v>0),`透明空图 ${p}`)
  }
  assert.equal(pending.size,0,'清单遗漏')
  return {snapshot:digest(bytes),...sizes,icons:icons.size,evidence:!!file}
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  assert(process.argv[2],'node qa/check.mjs 数据根 [采集证据.json]')
  console.log(JSON.stringify(await verify(process.argv[2],process.argv[3])))
}
