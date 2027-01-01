import assert from 'node:assert/strict'
import {hash} from '../source.mjs'

const tabs = {champion:'champions',item:'items',synergy:'traits',augments:'augments'}
const live = 'https://op.gg/zh-cn/tft/meta-trends/'
const meta = 'https://api-hc.metatft.com/tft-'
const filter = '?queue=1100&patch=current&days=1&permit_filter_adjustment=true'
export const positive = n => Number.isSafeInteger(n) && n > 0
const unique = a => a.length && new Set(a).size === a.length
function fresh(ms) {
  const age = Date.now()-ms
  assert(Number.isFinite(ms) && age > -600000 && age < 86400000,'榜单时戳异常或超过一天')
}

// 仅拼接公开页面中的文本帧；不解释客户端指令，也不执行内嵌脚本。
export function page(bytes,tab) {
  let text = ''
  for (const [,frame] of bytes.toString('utf8').matchAll(/self\.__next_f\.push\((\[.*?\])\)<\/script>/gs)) {
    const [kind,body] = JSON.parse(frame)
    if (kind===1 && typeof body==='string') text+=body
  }
  const hits = []
  for (const record of text.split('\n')) {
    const json = record.match(/^[\da-f]+:([\[{].*)$/)?.[1]
    if (!json?.includes(tab==='comps'?'"generation":':`"tab":"${tab}"`)) continue
    JSON.parse(json,(_,v)=>{
      if (tab==='comps'?v?.payload?.value?.generation && v.payload.tables:v?.tab===tab && v.context && v.metadata) hits.push(v)
      return v
    })
  }
  assert(hits.length===1,`页面记录不唯一：${tab}`)
  return hits[0]
}
function production(...parts) {
  for(const x of parts) {
    assert(x && ![x.pbe,x.isPbe,x.is_pbe,x.isPBE].some(flag=>flag===true || flag===1 || flag==='true'),'拒绝测试环境')
    for(const k of ['queueId','queue_id']) if(x[k]!=null) assert(x[k]===1100,'非正式排位队列')
    for(const k of ['region','platform','environment','patch','version','tft_set']) assert(!/pbe/i.test(String(x[k]??'')),'非正式环境')
  }
}
function generation(g,ref) {
  for (const k of ['set','patch','artifactVersion','runId']) assert(g[k]===ref[k],`全球榜批次不一致：${k}`)
}
function scope(f,hours) {
  assert(f.region==='global' && f.tier==='PLATINUM+' && f.window===hours,'全球榜筛选不符')
}
export function board(p,hours,ref) {
  const {value:v} = p.payload, g=v.generation, m=v.metadata
  production(p,v,g,m,v.filters)
  assert(p.locale==='zh-cn' && v.status==='ready' && v.source==='v4' && m.sliceApplied===true && m.archived===false && m.newPatchAnalyzing===false,'全球榜非现行正式切片')
  assert(positive(g.set) && new RegExp(`^${g.set}\\.[1-9]\\d*[a-z]?$`).test(g.patch) && new RegExp(`^set${g.set}-v\\d+$`).test(g.artifactVersion) && /^\d{8}T\d{6}Z$/.test(g.runId),'赛季或批次标识异常')
  assert(m.currentPatch===g.patch && p.statsVersions.length===1 && p.statsVersions[0]===g.patch,'全球榜混版')
  generation(g,m.active)
  if (ref) generation(g,ref)
  scope(v.filters,hours)
  fresh(Date.parse(m.updatedAt))
  assert(positive(m.gameCount) && m.optionCounts.windows[hours]===m.gameCount,'全球榜窗口分母不符')
  assert(unique(v.comps.map(r=>r.id)),'全球榜为空或重复')
  for (const {id,stats,teamCode} of v.comps) {
    assert(/^[a-f0-9]{32}$/.test(id) && new RegExp(`^02[0-9a-f]{30}TFTSet${g.set}$`,'i').test(teamCode),'阵容编号或码异常')
    assert(positive(stats.count) && stats.count<=m.gameCount && Number.isFinite(stats.pickRate) && Math.abs(stats.pickRate-stats.count/m.gameCount)<1e-10,'全球榜登场率分母不符')
  }
  return {...g,rows:v.comps.length,total:m.gameCount,updatedAt:m.updatedAt}
}
export function verifyTab(d,tab,{set,patch}) {
  const c=d.context, section=tabs[tab]
  production(d,c)
  assert(c.locale==='zh-cn' && c.apiLocale==='zh_CN' && c.region==='global' && c.tier==='ALL' && c.status==='ready' && c.season===set && c.version===patch && c.versions.length===1 && c.versions[0]===patch,'图鉴混版或筛选异常')
  assert((c.queueId===null || c.queueId===1100) && c.queues.length===1 && c.queues[0].id===1100 && c.queues[0].queueType==='RANKED_TFT','不是正式排位图鉴')
  assert(d.tab===tab && d.sectionStatus[section]==='ready' && d[section].length && d.metadata[section].length,'缺少图鉴资料')
  if(tab==='champion') assert(d.sectionStatus.recommendations==='ready' && d.recommendations.length,'缺少英雄推荐')
  if(tab==='augments') assert(d.augments.every(a=>a.sourceVersion===patch),'强化混版')
  return d
}
export function rank(d,g,cluster,patchRequired=true) {
  production(d)
  assert(d.queue_id===1100 && d.tft_set===`TFTSet${g.set}`,'聚类赛季或队列不符')
  fresh(d.updated)
  if(cluster!=null || 'cluster_id' in d) assert(d.cluster_id===cluster,'聚类批次不符')
  if(patchRequired || 'resolved_patch' in d) patchCheck(d.resolved_patch,g)
}
function patchCheck(p,g) {
  assert(p && /^\d+\.\d+$/.test(p.patch) && Object.hasOwn(p,'b_patch_version') && /^[a-z]?$/.test(p.b_patch_version??'') && p.patch+(p.b_patch_version??'')===g.patch,'聚类补丁不符')
}
export function distribution(places) {
  assert(Array.isArray(places) && places.length===8 && places.every(n=>Number.isSafeInteger(n)&&n>=0),'名次分布无效')
  let count=0,points=0,top=0
  places.forEach((n,i)=>{ count+=n; points+=n*(i+1); if(i<4) top+=n })
  assert(positive(count) && positive(points),'名次无样本或溢出')
  return {count,avg:points/count,top4:top/count,win:places[0]/count}
}
export function standings(rows,ids) {
  assert(unique(rows.map(r=>r.cluster)),'聚类榜为空或重复')
  const totals=rows.find(r=>r.cluster==='')?.places
  assert(totals?.length===1 && positive(totals[0]),'缺聚类分母')
  const total=totals[0], stats=new Map()
  let remaining=total
  for(const {cluster,places,count} of rows) {
    if(cluster==='') continue
    const s=distribution(places.slice(0,-1))
    assert(s.count===count && places[8]===count,'聚类名次与计数不一致')
    remaining-=count
    if(cluster!=='-1') stats.set(cluster,{...s,pick:count/total})
  }
  assert(remaining===0 && stats.size===ids.length && ids.every(k=>stats.has(k)),'聚类分母或成员不一致')
  return {stats,total}
}
async function anchor(read,g) {
  const a=await read('comps-api/latest_cluster_info'), c=a.cluster_info, info=c.cluster_details
  production(a,c,info)
  const cluster=c.cluster_id
  assert(positive(cluster) && cluster===a.cluster_id && c.is_default===true && c.is_deleted===false && c.is_failed===false && c.state==='published','聚类非默认正式发布')
  assert([a,c,info].every(x=>x.tft_set===`TFTSet${g.set}`),'聚类赛季不一致')
  const ids=info.clusters.map(x=>{assert(positive(x.Cluster)); return String(x.Cluster)})
  assert(unique(ids),'聚类成员重复或为空')
  const d=await read('comps-api/comps_stats?queue=1100&patch=current&days=3&rank=CHALLENGER,DIAMOND,EMERALD,GRANDMASTER,MASTER,PLATINUM&permit_filter_adjustment=true','stats')
  rank(d,g,cluster)
  const {stats,total}=standings(d.results,ids)
  const places=Object.fromEntries(d.results.map(r=>[r.cluster,r.places]))
  return {ids,stats,info,places,proof:{set:g.set,patch:g.patch,cluster,fingerprint:hash(JSON.stringify(info)),rows:ids.length,total,updatedAt:new Date(d.updated).toISOString()}}
}
async function pool(tasks) {
  const it=tasks.values()
  let failure
  async function worker(){
    for(const task of it) {
      if(failure) return
      try { await task() } catch(error) { failure??=error; return }
    }
  }
  await Promise.all([worker(),worker(),worker()])
  if(failure) throw failure
}
export async function gather(get) {
  const {renderedBoard}=await import('./positions.mjs')
  const urls={}, pages={}, rendered={}
  async function bytes(url,refs,key) {
    const body=await get(url)
    if(key) refs[key]??={url,sha256:hash(body)}
    return body
  }
  async function opPage(query='comps',tab='comps',deck) {
    const body=await bytes(live+query,pages,deck??query)
    const p=page(body,tab)
    if(deck) rendered[deck]=renderedBoard(body.toString(),p.initialDetail.data.guide.positioning)
    return p
  }
  const read=async (path,key)=>JSON.parse((await bytes(meta+path,urls,key)).toString('utf8'))
  const start=await opPage(), first=board(start,72), {set,patch}=first
  const open=await anchor(read,first), {cluster}=open.proof
  const op={comps:start.payload,windows:[start.payload.value],details:{},pages,rendered}, raw={...open,details:{},bases:{},urls}
  const tasks=Object.keys(tabs).map(tab=>async()=>{op[tab]=verifyTab(await opPage(tab,tab),tab,first)})
  const query=(window,extra={})=>'comps?'+new URLSearchParams({region:'global',tier:'PLATINUM+',window,...extra})
  for(const hours of [48,24]) tasks.push(async()=>{
    const p=await opPage(query(hours))
    board(p,hours,first)
    op.windows.push(p.payload.value)
  })
  for(const key of ['units','items']) tasks.push(async()=>{
    const d=await read('stat-api/'+key+filter,key)
    rank(d,first)
    assert(d.games.length===1 && positive(d.games[0].count),'聚类图鉴多版或样本为空')
    patchCheck(d.games[0],first)
    raw[key]=d
  })
  const bases=await read('comps-api/comps_data?queue=1100','bases')
  rank(bases,first,cluster,false)
  const b=bases.results.data
  raw.bases=b.cluster_details
  assert(b.cluster_id===cluster && b.tft_set===bases.tft_set && Object.keys(raw.bases).length===open.ids.length,'聚类资料不全')
  for(const r of op.comps.value.comps) tasks.push(async()=>{
    const p=await opPage(query(72,{deckId:r.id,version:first.artifactVersion,runId:first.runId}),'comps',r.id)
    board(p,72,first)
    const d=p.initialDetail?.data
    assert(p.initialDeckId===r.id && p.initialDetail?.locale==='zh-cn' && d?.comp.id===r.id && d.comp.teamCode===r.teamCode,'详情与榜单阵容不一致')
    production(d,d.generation,d.filters)
    generation(d.generation,first)
    scope(d.filters,72)
    assert.deepEqual(d.comp.units.map(u=>u.key),r.units.map(u=>op.comps.tables.champions[u.champion].key),'阵容副本不一致')
    op.details[r.id]=d
  })
  for(const key of open.ids) tasks.push(async()=>{
    assert(String(raw.bases[key]?.Cluster)===key,'聚类基础资料错位')
    const d=await read(`comps-api/comp_details?queue=1100&cluster_id=${cluster}&comp=${key}`,key)
    rank(d,first,cluster,false)
    assert(d.results.cluster===key,'聚类详情错位')
    raw.details[key]=d.results
  })
  await pool(tasks)
  op.windows.sort((a,b)=>b.filters.window-a.filters.window)
  const windows=op.windows.map(({filters,metadata})=>({window:filters.window,total:metadata.gameCount,updatedAt:metadata.updatedAt}))
  async function close(){
    const end=await anchor(read,first)
    assert(end.proof.cluster===cluster && end.proof.fingerprint===open.proof.fingerprint,'聚类采集期间切换批次')
    const p=await opPage(), last=board(p,72,first)
    const identities=v=>v.comps.map(c=>c.id+':'+c.teamCode).sort()
    assert.deepEqual(identities(p.payload.value),identities(op.comps.value),'全球榜采集中阵容变化')
    return {set,patch,queue:1100,meta:{first:open.proof,last:end.proof},op:{first,last,windows}}
  }
  return {op,raw,set,patch,close}
}
