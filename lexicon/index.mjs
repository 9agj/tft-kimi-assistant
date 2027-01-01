import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { zh } from './checks.mjs'
import { translated, itemLabel } from './meta-zh.mjs'
export { renderIcon } from './checks.mjs'

const sections={champion:'champions',item:'items',synergy:'traits',augments:'augments'}
const kinds={component:'散件',core:'核心',radiant:'光明',artifact:'神器',emblem:'转职',support:'辅助',misc:'其他',synergy:'羁绊道具'}
const tiers=['','silver','gold','prismatic']
const portrait='https://cdn.metatft.com/file/metatft/'
const metaImage=(table,key)=>`${portrait}${table}/${key.toLowerCase()}.png`

function validate(input){
  const patch=input.patch
  assert(/^19\.\d+[a-z]?$/.test(patch),'未核验的赛季版本')
  const generation=input.comps.value.generation
  assert(generation.patch===patch && generation.set===19 && (input.set===undefined || input.set===19) && (input.patch===undefined || input.patch===patch),'未核验的正式补丁')
  for(const [tab,table] of Object.entries(sections)){
    const page=input[tab], c=page.context
    assert(page.tab===tab && page.sectionStatus[table]==='ready' && page[table].length && c.status==='ready','图鉴来源不完整')
    assert(c.locale==='zh-cn' && c.apiLocale==='zh_CN' && c.region==='global' && c.tier==='ALL' && c.season===19 && c.version===patch && isDeepStrictEqual(c.versions,[patch]),'图鉴混版')
    assert([null,1100].includes(c.queueId) && c.queues.length===1 && c.queues[0].id===1100 && c.queues[0].queueType==='RANKED_TFT','图鉴非正式排位')
  }
  const {champion,synergy,item}=input
  assert(champion.recommendations.length && champion.sectionStatus.recommendations==='ready','缺少出装样本')
  for(const table of ['champions','items','traits']) assert(isDeepStrictEqual(champion.metadata[table],synergy.metadata[table]),'图鉴跨页数据不一致')
  const items=new Map(champion.metadata.items.map(i=>[i.key,i]))
  assert(item.metadata.items.every(i=>isDeepStrictEqual(i,items.get(i.key))),'装备元数据不一致')
}

function register(source){
  const lookup={}, icons=new Map()
  const base=(table,row)=>({id:ref(table,row.key),name:zh(row.name),icon:''})
  const ref=(table,key)=>{
    const id=lookup[table].get(key)
    assert(id,'图鉴关联缺失')
    return id
  }
  for(const [table,rows] of Object.entries(source)){
    const dict=lookup[table]=new Map()
    for(const {key,imageUrl} of rows){
      assert(/^(?:DA|TFT)_\w+\+?$/.test(key) && !/pbe|_latest/i.test(key+imageUrl) && !dict.has(key),'非法或重复的图鉴编号')
      const hash=createHash('sha256').update(table+'\0'+key).digest('hex')
      const id=BigInt('0x'+hash.slice(0,24)).toString()
      const op=/^https:\/\/(?:c-tft-api\.op\.gg\/img\/set\/19\/tft-(?:champion\/tiles|item|trait|augment)|tft-api\.op\.gg\/api\/v3\/meta\/augment-icons)\/[\w.-]+\.(?:svg|png|jpg|webp)$/
      assert(!icons.has(id) && op.test(imageUrl),'非正式统计站图标')
      dict.set(key,id)
      icons.set(id,imageUrl)
    }
  }
  return {lookup,icons,base,ref}
}

function equipment(source,traits,{base,ref}){
  const parts=new Set(source.filter(x=>x.category==='component').map(x=>x.key))
  const reverse=new Map([...parts].map(k=>[k,new Set()]))
  const result=source.map(row=>{
    assert(Object.hasOwn(kinds,row.category),'未识别装备类别')
    const item=base('items',row),[a,b]=row.compositions
    if(row.compositions.length){
      assert(row.compositions.length===2 && !parts.has(row.key) && parts.has(a) && parts.has(b) && !reverse.get(a).has(b),'不完整或重复的配方')
      reverse.get(a).add(b)
      reverse.get(b).add(a)
    }
    if(row.category==='emblem'){
      const matches=traits.filter(t=>item.name===t.name+'纹章')
      assert(matches.length===1,'纹章羁绊不唯一')
      item.trait=matches[0].id
    }
    let text=row.description
    if(row.key==='DA_Heavenscale19_DangerousItem' && row.effects.PlayerHealthXPPercent===0.2)
      text=text.replace('20%玩家生命值的经验值(??经验值)','20%玩家生命值的经验值（随当前生命值变化）')
    const stats=row.category==='component'?'':row.statDescription
    return {...item,category:kinds[row.category],components:row.compositions.map(k=>ref('items',k)),description:zh([stats,zh(text)].filter(Boolean).join('\n'))}
  })
  assert(result.length===175 && result.filter(x=>x.trait).length===22 && parts.size===10 && [...reverse.values()].every(s=>s.size===10),'双向配方或纹章缺失')
  return result
}

function applyStats(input,champions,items,ref){
  const index=new Map([...champions,...items].map(x=>[x.id,x]))
  const sample=r=>{
    assert(Number.isSafeInteger(r.totalCount) && r.totalCount>0 && Number.isFinite(r.avgPlacement) && r.avgPlacement>=1 && r.avgPlacement<=8,'出装样本异常')
    return {count:r.totalCount,avg:r.avgPlacement}
  }
  for(const [page,table,field] of [['champion','champions','characterId'],['item','items','itemId']]) for(const r of input[page][table]){
    const target=index.get(ref(table,r[field]))
    const {winRate:win,top4Rate:top4}=r
    assert(r.key===r[field] && !target.stats && Number.isFinite(win) && Number.isFinite(top4) && 0<=win && win<=top4 && top4<=1,'图鉴样本比率或关联异常')
    if(table==='items') target.users=r.champions.map(x=>ref('champions',x.characterId))
    target.stats={...sample(r),top4,win}
  }
  for(const r of input.champion.recommendations){
    const target=index.get(ref('champions',r.characterId))
    assert(target.stats && r.itemNames.length>=1 && r.itemNames.length<=3,'推荐装备数量异常')
    target.builds.push({...sample(r),items:r.itemNames.map(k=>ref('items',k))})
  }
}

function opCatalog(input){
  const m=input.champion.metadata
  const source={champions:m.champions.map(x=>({...x,imageUrl:x.tileImageUrl})),traits:m.traits,items:m.items,augments:input.augments.metadata.augments}
  const reg=register(source),{base,lookup,icons,ref}=reg
  const champions=source.champions.map(x=>{
    const title=zh(x.ability.name)
    const text=zh(x.ability.description,true)
    const traits=x.traits.map(t=>ref('traits',t.key))
    assert(new Set(traits).size===traits.length && (x.cost===0 || traits.length),'棋子羁绊不完整')
    return {...base('champions',x),traits,cost:x.cost,special:x.cost===0,ability:text.startsWith(title+'：')?text:title+'：'+text,builds:[]}
  })
  assert(source.traits.length===50,'羁绊数量异常')
  const traits=source.traits.map(x=>{
    const trait=base('traits',x),all=x.styleLevels.map(l=>l.min)
    assert(isDeepStrictEqual(all,x.styleEffects.map(l=>l.minUnits)),'羁绊样式与阈值不一致')
    const thresholds=all.filter(n=>n!==0)
    assert((thresholds.length || x.key==='DA_MysticInstrument19') && thresholds.every((n,i)=>Number.isInteger(n) && n>(thresholds[i-1]??0)),'羁绊阈值缺失或倒序')
    assert(!x.levels.length || isDeepStrictEqual(thresholds,x.levels.map(l=>l.count)),'羁绊描述层级冲突')
    const members=new Set(x.champions.map(c=>ref('champions',c.key)))
    assert(champions.every(h=>h.special || h.traits.includes(trait.id)===members.has(h.id)),'羁绊双向关联冲突')
    return {...trait,thresholds,description:zh([x.description,...x.levels.map(l=>zh(l.description))].filter(Boolean).join('\n'))}
  })
  for(const row of input.synergy.traits) ref('traits',row.traitId)
  const items=equipment(source.items,traits,reg)
  applyStats(input,champions,items,ref)
  const grades=new Map()
  for(const x of input.augments.augments){
    assert(x.sourceVersion===input.patch && /^(OP|[SABCD])$/.test(x.opTier) && !grades.has(x.key) && lookup.augments.has(x.key),'强化评级版本或编号冲突')
    grades.set(x.key,x.opTier)
  }
  const augments=source.augments.map(x=>{
    const rarity=['','白银','黄金','棱彩'][tiers.indexOf(x.tier)]
    assert(rarity,'强化品质缺失')
    return {...base('augments',x),description:zh(x.description),rarity,grade:grades.get(x.key)??'未评级',stages:[]}
  })
  const records={}
  for(const [table,rows] of Object.entries(source)){
    const tab=table==='augments'?'augments':table==='traits'?'synergy':'champion'
    const url='https://op.gg/zh-cn/tft/meta-trends/'+tab
    rows.forEach(({key},index)=>{
      const record={table,rawId:key,url,index,path:`metadata.${table}`,sha256:input.pages?.[tab]?.sha256}
      records[ref(table,key)]=record
      const page=table==='items'?'item':tab
      const rowIndex=input[page][table].findIndex(x=>x.key===key)
      if(rowIndex>=0) record.statsSource={url:'https://op.gg/zh-cn/tft/meta-trends/'+page,index:rowIndex,path:table}
      if(table==='champions') record.buildIndices=input.champion.recommendations.flatMap((x,i)=>x.characterId===key?[i]:[])
    })
  }
  return {catalog:{lookup,champions,items,traits,augments},icons,evidence:{records,gaps:['强化阶段无记录','技能仅转录原站说明，未补充外部更新']}}
}

function metaCatalog(raw,patch,icons){
  assert(raw.proof.set===19 && raw.proof.patch===patch,'聚类资料补丁不一致')
  const lookup={champions:new Map(),items:new Map(),traits:new Map(),augments:new Map()}
  const catalog={lookup,champions:[],items:[],traits:[],augments:[]},records={}
  function record(table,key,index,source,path,fields){
    assert(/^(?:DA|TFT\d*)_\w+\+?$/.test(key) && !/pbe|_latest/i.test(key) && !lookup[table].has(key),'聚类编号异常')
    const hash=createHash('sha256').update(`meta\0${table}\0${key}`).digest('hex')
    const id=BigInt('0x'+hash.slice(0,24)).toString()
    assert(!icons.has(id),'聚类编号冲突')
    const label={champions:'英雄',items:'装备',traits:'羁绊'}[table]
    lookup[table].set(key,id)
    icons.set(id,metaImage(table,key))
    catalog[table].push({id,name:`${label}名称未核实`,icon:'',...fields})
    const origin=raw.urls?.[source]
    const url=source==='units'||source==='items'
      ? `https://api-hc.metatft.com/tft-stat-api/${source}?queue=1100&patch=current&days=1&permit_filter_adjustment=true`
      : 'https://api-hc.metatft.com/tft-comps-api/latest_cluster_info'
    if(origin) assert(origin.url===url,'聚类记录来源冲突')
    records[id]={table,rawId:key,url,index,path,sha256:origin?.sha256}
  }
  for(const page of ['units','items']){
    const data=raw[page],version=data.resolved_patch
    assert(data.tft_set==='TFTSet19' && data.queue_id===1100 && version.patch+(version.b_patch_version??'')===patch,'聚类图鉴非同版排位')
    data.results.forEach((row,i)=>{
      if(page==='units') record('champions',row.unit,i,page,'results',{traits:[],builds:[]})
      else record('items',row.itemName,i,page,'results',{components:[]})
    })
  }
  const info=raw.info
  assert(info?.tft_set==='TFTSet19' && createHash('sha256').update(JSON.stringify(info)).digest('hex')===raw.proof.fingerprint,'聚类词表与榜单指纹不一致')
  const url='https://api-hc.metatft.com/tft-comps-api/latest_cluster_info'
  const uncertain=[]
  Object.entries(info.trait_lookup).forEach(([key,t],index)=>{
    assert(t.apiName===key,'聚类羁绊标识不一致')
    const counts=t.levels.map(x=>x.num)
    const verified=counts.length && counts.every((n,i)=>Number.isInteger(n) && n>(counts[i-1]??0))
    if(!verified) uncertain.push(key)
    record('traits',key,index,'info','cluster_info.cluster_details.trait_lookup',{name:translated(t.name)??'羁绊名称未核实',thresholds:verified?counts:[]})
  })
  for(const [key,id] of lookup.champions){
    const hero=info.unit_lookup[key]
    assert(hero?.apiName===key && Number.isSafeInteger(hero.unit_cost) && hero.unit_cost>=0,'聚类棋子身份或费用不符')
    const traits=hero.trait_bonus.map(x=>{
      assert(lookup.traits.has(x.apiName) && info.trait_lookup[x.apiName].name===x.trait,'聚类棋子羁绊引用不一致')
      return lookup.traits.get(x.apiName)
    })
    Object.assign(catalog.champions.find(x=>x.id===id),{name:translated(hero.name)??'英雄名称未核实',cost:hero.unit_cost,traits})
    records[id].nameSource={url,path:'cluster_info.cluster_details.unit_lookup',rawId:key}
  }
  const unknownItems=[]
  for(const item of catalog.items){
    const entry=records[item.id],key=entry.rawId
    const label=itemLabel(key,info)
    if(!label){unknownItems.push(key);continue}
    item.name=label
    const trait=info.emblem_lookup?.[key+'_Emblem']
    if(trait) entry.nameSource={url,path:'cluster_info.cluster_details.emblem_lookup',rawId:key+'_Emblem',trait}
  }
  return {catalog,evidence:{records,uncertain,unknownItems,gaps:['原站正式排位接口未提供技能、配方与强化图鉴','装备为本站统计键与纹章索引的语义译名；英雄和羁绊按本站英文名称翻译；零值或重复阈值未列出']}}
}

export async function buildCatalog(input){
  validate(input)
  const op=opCatalog(input)
  const meta=metaCatalog(input.meta,input.patch,op.icons)
  return {op:op.catalog,meta:meta.catalog,icons:op.icons,evidence:{op:op.evidence,meta:meta.evidence}}
}
