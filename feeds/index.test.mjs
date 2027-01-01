import test from 'node:test'
import assert from 'node:assert/strict'
import {board,rank,standings,distribution,verifyTab,page} from './sources.mjs'
import {roster} from './index.mjs'
import {distributions,renderedBoard,globalBoard,checkPositions} from './positions.mjs'

// 仅用于离线门禁反例，不进入采集入口。
const g={set:23,patch:'23.8a',runId:'20261001T120000Z',artifactVersion:'set23-v17'}
const teamCode='02'+'003004003'.padEnd(30,'0')+'TFTSet23'
function source() {
  const metadata={sliceApplied:true,archived:false,newPatchAnalyzing:false,currentPatch:g.patch,active:g,updatedAt:new Date().toISOString(),gameCount:100,optionCounts:{windows:{72:100}}}
  const comps=[{id:'f'.repeat(32),stats:{count:3,pickRate:0.03},teamCode}]
  return {locale:'zh-cn',statsVersions:[g.patch],payload:{tables:{},value:{generation:g,source:'v4',status:'ready',filters:{region:'global',tier:'PLATINUM+',window:72},metadata,comps}}}
}
test('仅接受唯一页面数据帧，分帧可重组',()=>{
  const s='aa:'+JSON.stringify([source()])+'\n'
  const frame=x=>`<script>self.__next_f.push(${JSON.stringify([1,x])})</script>`
  assert.equal(board(page(frame(s.slice(0,45))+frame(s.slice(45)),'comps'),72).total,100)
  assert.throws(()=>page(frame(s)+frame(s),'comps'),/不唯一/)
  assert.throws(()=>page('','comps'),/不唯一/)
})
test('拒绝旧版、错窗、漂移、名次样本分母错位',()=>{
  assert.throws(()=>board(source(),48),/筛选/)
  assert.throws(()=>board(source(),72,{...g,runId:'20260930T120000Z'}),/批次/)
  for(const invalid of [{isPbe:true},{environment:'PBE'},{queueId:1090},{archived:true},{newPatchAnalyzing:true},{currentPatch:'PBE'},{gameCount:99},{updatedAt:'2000-01-01'}]) {
    const p=source()
    Object.assign(p.payload.value.metadata,invalid)
    assert.throws(()=>board(p,72))
  }
  const p=source()
  p.payload.value.comps[0].stats.pickRate=0.1
  assert.throws(()=>board(p,72),/分母/)
})
test('图鉴不能混入其它模式或多版本',()=>{
  const context={locale:'zh-cn',apiLocale:'zh_CN',region:'global',tier:'ALL',season:g.set,version:g.patch,versions:[g.patch],queueId:null,queues:[{id:1100,queueType:'RANKED_TFT'}],status:'ready'}
  const data={context,tab:'item',items:[{}],metadata:{items:[{}]},sectionStatus:{items:'ready'}}
  verifyTab(data,'item',g)
  context.queues.push({id:1090})
  assert.throws(()=>verifyTab(data,'item',g),/排位/)
  context.queues.pop()
  context.versions.push('23.7')
  assert.throws(()=>verifyTab(data,'item',g),/混版/)
})
test('聚类明确验证小补丁、赛季、队列和集群',()=>{
  const r={queue_id:1100,tft_set:'TFTSet23',cluster_id:123,updated:Date.now(),resolved_patch:{patch:'23.8',b_patch_version:'a'}}
  rank(r,g,123)
  for(const mismatch of [{queue_id:1090},{tft_set:'TFTSet23PBE'},{cluster_id:124},{resolved_patch:{patch:'23.8'}},{resolved_patch:{patch:'23.8',b_patch_version:'b'}}]) assert.throws(()=>rank({...r,...mismatch},g,123))
})
test('名次分布严格复算，未分类纳入分母但不单独上榜',()=>{
  const rows=[{cluster:'',places:[10]},{cluster:'3',places:[2,1,0,1,0,0,0,1,5],count:5},{cluster:'-1',places:[0,0,0,0,5,0,0,0,5],count:5}]
  const {stats}=standings(rows,['3'])
  assert.deepEqual([...stats],[['3',{count:5,pick:0.5,avg:3.2,win:0.4,top4:0.8}]])
  assert.throws(()=>standings([...rows,rows[0]],['3']),/重复/)
  assert.throws(()=>standings(rows,['2']),/成员/)
  rows[0].places=[11]
  assert.throws(()=>standings(rows,['3']),/分母/)
  rows[1].count=4
  assert.throws(()=>standings(rows,['3']),/计数/)
  assert.throws(()=>distribution([0,0,0,0,0,0,0,0]))
  assert.throws(()=>distribution([1,2,0,0,0,0,0,-1]))
})
test('聚类仅展示原始格号和频次，副本不重复累计',()=>{
  const h={甲:{positions:[{cell:'cell_1',count:100},{cell:'cell_22',count:91}]}}
  assert.deepEqual(distributions(['甲','甲'],['1','1'],h),[{unit:'1',cells:[{rawCell:1,count:100},{rawCell:22,count:91}]}])
  h.甲.positions[0].cell='cell_29'
  assert.throws(()=>distributions(['甲'],['1'],h),/无效/)
})
test('全球榜按展示格转换，拒绝冲突、超额副本、错误方向',()=>{
  const p={available:true,rows:4,columns:7,scope:'global_unit_positions_deck_independent',displayRowOrder:'front_to_back',units:[{cell:0,sourceCell:4,unit:{key:'甲'}},{cell:27,unit:{key:'甲'}}]}
  const empty='<span class="shrink-0"><svg></svg></span>', unit='<div data-slot="tft-avatar"><a href="/meta-trends/champion/甲?"></a></div>'
  const html='>站位</h4>'+(unit+empty.repeat(26)+unit).repeat(2)+'</section>'
  const cells=renderedBoard(html,p)
  assert.deepEqual(globalBoard(['甲','甲'],p,k=>k,cells).map(x=>[x.unit,x.cell,x.items]),[['甲',1,[]],['甲',28,[]]])
  assert.throws(()=>globalBoard(['甲','乙'],p,k=>k,cells),/副本/)
  assert.throws(()=>renderedBoard(html.replace('甲','乙'),p),/不一致/)
  assert.throws(()=>renderedBoard(html,{...p,displayRowOrder:'back_to_front'}))
  assert.throws(()=>checkPositions(['甲','甲'],[{unit:'甲',cell:2},{unit:'甲',cell:2}]))
  assert.deepEqual(renderedBoard('',{available:false,reason:'source_unavailable'}),[])
  assert.deepEqual(renderedBoard('>站位</h4><div aria-hidden="true">'+empty.repeat(56),p),[])
})
test('仅保留来源直接披露的阵容码',()=>{
  assert.equal(roster(['甲','乙','甲'],23,teamCode),teamCode)
  assert.equal(roster(['甲','乙','甲'],23,null),'')
  assert.throws(()=>roster(['甲','乙'],23,teamCode))
  assert.throws(()=>roster(['甲','乙','甲'],24,teamCode))
})
