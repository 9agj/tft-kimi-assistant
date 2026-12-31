import {test} from 'node:test'
import assert from 'node:assert/strict'
import {collectMeta} from './index.mjs'

function fixture(change=()=>{}) {
  const catalog={champions:[{id:'1',name:'安妮',opStats:{count:2}}],items:[{id:'2',name:'护盾'}],traits:[{id:'3',name:'法师'}],lookup:{champions:new Map([['hero','1']]),items:new Map([['item','2']]),traits:new Map([['trait','3']])}}
  const patch={patch:'19.2',b_patch_version:'b'}
  const tft_set='TFTSet19', cluster_id=432, queue_id=1100
  const places=[1,2,3,4,5,6,7,8]
  const cluster='432000', Cluster=432000
  const common={tft_set,queue_id}, group={...common,cluster_id}
  const stat={...common,games:[{...patch,count:100}],resolved_patch:patch}
  const sample={count:10,avg:4}
  const docs={
    latest_cluster_info:{cluster_id,tft_set,cluster_info:{cluster_id,tft_set,state:'published',is_default:true,is_deleted:false,is_failed:false,cluster_details:{tft_set,clusters:[{Cluster}]}}},
    comps_stats:{...group,resolved_patch:patch,results:[{cluster:'',places:[36]},{cluster,places:[...places,36],count:36}]},
    comps_data:{...group,results:{data:{tft_set,cluster_id,cluster_details:{[cluster]:{Cluster,units_string:'hero, hero',traits_string:'trait_1',name:[{name:'hero',type:'unit'}],stars:['hero'],levelling:'Fast 8'}}}}},
    units:{...stat,results:[{unit:'hero',places},{unit:'unknown',places}]},items:{...stat,results:[{itemName:'ITEM',places}]},
    comp_details:{...group,results:{cluster,builds:[{cluster,unit:'hero',buildName:['item','item'],...sample}],early_options:{4:[{cluster,unit_list:'hero',...sample}]},options:{8:[{units_list:'hero&hero',...sample}]},trends:[{day:'2026-12-30T00:00:00.000Z',...sample}],counters:[{against:Cluster,place_change:0.1}],positioning:{units:{hero:{positions:[{cell:'cell_22',count:300},{cell:'cell_7',count:1}]}}}}}
  }
  const calls={}
  const get=async url=>{
    const u=new URL(url)
    assert.equal(u.origin,'https://api-hc.metatft.com')
    const key=u.pathname.split('/').at(-1)
    if(key!=='latest_cluster_info') assert.equal(u.searchParams.get('queue'),'1100')
    const doc=structuredClone(docs[key])
    calls[key]=(calls[key]??0)+1
    change(key,doc,calls[key])
    return Buffer.from(JSON.stringify(doc))
  }
  return {get,catalog,set:19,patch:'19.2b'}
}

test('同版关联、两份副本、站位翻行、分母与无法关联记录',async()=>{
  const args=fixture()
  const {comps:[c],evidence}=await collectMeta(args)
  assert.deepEqual(c.stats,{count:36,avg:204/36,win:1/36,top4:10/36,pick:1})
  assert.deepEqual(c.positions,[{unit:'1',cell:1},{unit:'1',cell:28}])
  assert.deepEqual(c.late[0].units,['1','1'])
  assert.deepEqual(c.builds[0].items,['2','2'])
  assert.deepEqual(c.counters,[])
  assert.deepEqual(evidence.unmatched.champions,['unknown'])
  assert.equal(args.catalog.items[0].stats.count,36)
  assert.equal(args.catalog.champions[0].opStats.count,2)
  assert.equal(evidence.inputs.length,8)
})
for(const [label,path,mutate,at=1] of [
  ['拒绝测试队列','items',d=>d.queue_id=1090],
  ['拒绝混版样本','units',d=>d.games.push({patch:'19.1'})],
  ['拒绝混入其他集群','comp_details',d=>d.cluster_id++],
  ['拒绝错位详情','comp_details',d=>d.results.cluster='432001'],
  ['拒绝跨赛季','comps_data',d=>d.results.data.tft_set='TFTSet18'],
  ['拒绝无补丁榜单','comps_stats',d=>delete d.resolved_patch],
  ['拒绝名次分母不一致','comps_stats',d=>d.results[0].places[0]++],
  ['拒绝热修切换','comps_stats',d=>d.resolved_patch.b_patch_version='c',2],
  ['拒绝集群静默替换','latest_cluster_info',d=>d.cluster_info.cluster_details.clusters[0].Cluster++,2]
]) test(label,async()=>{
  const args=fixture((name,doc,n)=>{if(name===path&&n===at)mutate(doc)})
  await assert.rejects(collectMeta(args))
  assert.equal(args.catalog.champions[0].stats,undefined)
  assert.equal(args.catalog.items[0].stats,undefined)
})
