import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { buildCatalog, renderIcon } from './index.mjs'
import { zh } from './checks.mjs'
import { itemLabel } from './meta-zh.mjs'

test('装备仅译本站明确统计键和本站纹章索引',()=>{
  assert.equal(itemLabel('DA_AdaptiveHelm_Radiant',{}),'光明·适应性头盔')
  assert.equal(itemLabel('DA_DeathbladeRadiant',{}),'光明·死亡之刃')
  assert.equal(itemLabel('DA_Component_BFSword',{}),'暴风大剑')
  assert.equal(itemLabel('DA_Unknown',{}),undefined)
  assert.equal(itemLabel('TFT_Emblem_CHANGEME',{}),undefined)
  assert.equal(itemLabel('TFT_Emblem_CHANGEME',{emblem_lookup:{TFT_Emblem_CHANGEME_Emblem:'DA_Prodigy19'},trait_lookup:{DA_Prodigy19:{name:'Prodigy'}}}),'天才纹章')
})

test('未翻译名称和动态占位符不能外露',()=>{
  assert.equal(zh('获得15% %i:scaleAD%'),'获得15% 物理加成')
  for(const text of ['伤害 %i:scaleUnknown%','经验值(??经验值)','经验值＠占位','英雄DA_Rakan19','测试服','技能 <br>123ABC']) assert.throws(()=>zh(text))
})

test('拒绝非正式补丁与无效图标',async()=>{
  for(const patch of ['18.2','19.2b-PBE','19.2_latest']) await assert.rejects(buildCatalog({patch}),/版本/)
  await assert.rejects(renderIcon(Buffer.from('<html>请求失败</html>')))
  await assert.rejects(renderIcon(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"/>')),/可见内容/)
})

const replay=process.env.LEXICON_REPLAY
async function input(){
  const {op,raw}=JSON.parse(gunzipSync(await readFile(replay)))
  return {...op,meta:raw,set:19,patch:op.comps.value.generation.patch,get(){assert.fail('不得请求额外来源')}}
}

test('双站图鉴：逐项来源、图标隔离、无借用和推演',{skip:!replay},async()=>{
  const src=await input(),c=await buildCatalog(src)
  assert.equal(c.codes,undefined)
  assert.equal(c.op.champions.length,src.champion.metadata.champions.length)
  assert.equal(c.op.augments.length,src.augments.metadata.augments.length)
  assert.equal(c.op.items.filter(i=>i.components.length===2).length,55)
  for(const x of src.augments.augments) assert.equal(c.op.augments.find(a=>a.id===c.op.lookup.augments.get(x.key)).grade,x.opTier)
  for(const x of src.item.items) assert.deepEqual(c.op.items.find(i=>i.id===c.op.lookup.items.get(x.key)).users,x.champions.map(y=>c.op.lookup.champions.get(y.characterId)))
  assert.equal(c.meta.champions.length,src.meta.units.results.length)
  assert.equal(c.meta.items.length,src.meta.items.results.length)
  assert.deepEqual(c.evidence.meta.unknownItems,[])
  assert(c.meta.items.every(x=>zh(x.name)===x.name && !x.name.includes('未核实')))
  assert.equal(new Set(c.meta.items.map(x=>x.name)).size,c.meta.items.length)
  assert.equal(c.meta.augments.length,0)
  assert(c.meta.champions.every(x=>!x.builds.length && !x.ability))
  assert(c.meta.items.every(x=>!x.components.length && !x.users))
  const unique=new Set()
  for(const site of ['op','meta']) for(const [table,lookup] of Object.entries(c[site].lookup)) for(const [key,id] of lookup){
    assert(!unique.has(id)); unique.add(id)
    const evidence=c.evidence[site].records[id]
    assert.equal(evidence.rawId,key)
    assert.equal(evidence.table,table)
    assert.equal(new URL(evidence.url).hostname,site==='op'?'op.gg':'api-hc.metatft.com')
    const host=new URL(c.icons.get(id)).hostname
    assert(site==='op'?['c-tft-api.op.gg','tft-api.op.gg'].includes(host):host==='cdn.metatft.com')
  }
  assert.equal(unique.size,c.icons.size)
})

test('真实输入复验：拒绝图鉴混版、错误指向与跨站借图',{skip:!replay},async()=>{
  const src=await input()
  for(const mutate of [
    d=>d.augments.augments[0].sourceVersion='19.1',
    d=>d.champion.context.queues[0].id=0,
    d=>d.item.items[0].winRate=2,
    d=>d.meta.proof.patch='19.1',
    d=>d.meta.units.resolved_patch.patch='pbe',
    d=>d.meta.items.results[0].itemName='DA_PBE',
    d=>{for(const t of ['champion','item','synergy']) d[t].metadata.items.find(x=>x.compositions.length).compositions.pop()},
    d=>{for(const t of ['champion','synergy']) d[t].metadata.traits[0].styleLevels[0].min=-2},
    d=>{for(const t of ['champion','synergy']) d[t].metadata.champions[0].tileImageUrl='https://cdn.metatft.com/file/metatft/champions/da_19_ahri.png'}
  ]){
    const copy=structuredClone(srcWithoutFunction(src))
    mutate(copy)
    await assert.rejects(buildCatalog(copy))
  }
})
function srcWithoutFunction({get,...src}){return src}
