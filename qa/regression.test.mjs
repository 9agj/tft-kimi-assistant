// node --test qa/regression.test.mjs；内存变异只验证拒绝逻辑，不能作为正式快照。
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {checkText,snapshot} from './check.mjs'
import {newRound,consume,take,recommend,solveSlot} from '../guide/core.js'

const icon='icons/'+'0'.repeat(64)+'.png'
const stats={count:11,avg:4,top4:.57,win:.1,pick:.01}
function specimen(){
  return {schema:4,set:19,patch:'19.2b',generatedAt:'2026-12-31T00:00:00Z',
    champions:[{id:'1',name:'弈子',icon,cost:2,special:false,traits:['1'],ability:'造成伤害',builds:[]}],
    traits:[{id:'1',name:'羁绊',icon,description:'提高生命值',thresholds:[2]}],
    items:[{id:'1',name:'散件',icon,category:'核心',description:'提高护甲',components:[]},{id:'2',name:'合成装',icon,category:'核心',description:'获得护盾',components:['1','1']}],
    augments:[{id:'1',name:'强化',icon,description:'提供金币',rarity:'黄金',grade:'强势',stages:[2,3,4]}],
    comps:['meta','op'].map(source=>({source,id:'1',name:'阵容',grade:'顶尖',units:['1','1'],traits:['1'],stats:{...stats},positions:[{unit:'1',cell:1},{unit:'1',cell:2}],builds:[{unit:'1',items:['2']}],early:[],late:[],counters:[],trends:source==='op'?[24,48,72].map(window=>({window,count:2,avg:4})):[{day:'2026-12-30',count:5,avg:3}],stars:[],tips:'前期留牌',code:''}))}
}
test('内部标识、重名、重复棋子与可见文案隔离',()=>{
  assert.deepEqual(snapshot(specimen()).counts,{meta:1,op:1})
  for(const s of ['英文Ａ','待翻译','旧源datatft','PBE','--','1234','阵容_TFT19','体验服',''])assert.throws(()=>checkText(s,'负例'))
  for(const mutate of [d=>d.items=[],d=>d.champions[0].ability='技能AP',d=>d.traits[0].name='123',d=>d.augments[0].description='',d=>d.comps[0].stats.top4=80,d=>d.comps[1].trends[1].window=23,d=>d.comps[1].trends[0].day='2026-12-30',d=>d.comps[1].source='meta',d=>d.comps[1].positions[0].cell=2,d=>d.comps[0].builds[0].items=['999'],d=>d.comps[1].counters=[{id:'1',reason:'raw'}],d=>d.champions[0].extra='外来字段',d=>d.patch='19.2b-PBE']){
    const d=specimen();mutate(d);assert.throws(()=>snapshot(d),String(mutate))
  }
})
test('副本、双三槽、避同行隔离与超人口不求解',()=>{
  const d=specimen(),r=newRound()
  assert.equal(consume(['1','1'],{'1':1}).matched,1)
  assert.equal(r.choices.length,3);assert.equal(r.selected.length,3)
  r.choices[0]='1';assert(take(r,'1'));assert(!take(r,'1'))
  r.bought['1']=1
  const rows=recommend(d,'meta',r)
  assert.equal(rows.length,1);assert.equal(rows[0].comp.source,'meta');assert.equal(rows[0].progress.matched,1)
  r.excluded.push('1');assert.equal(recommend(d,'meta',r).length,0)
  assert.equal(solveSlot(d,r,0).results.length,0)
  assert.deepEqual(newRound().bought,{})
})
const android=resolve(import.meta.dirname,'../android')
function nativeFile(name){
  const files=readdirSync(join(android,'src'),{recursive:true}).filter(f=>f.split('/').at(-1)===name+'.java')
  assert.equal(files.length,1,name)
  return readFileSync(join(android,'src',files[0]),'utf8')
}
test('原生提示、通知、无障碍及资源文案',()=>{
  let scanned=0
  for(const name of ['MainActivity','Page','KimiApp','GuideService','Store','Cache','Rules']){
    const src=nativeFile(name)
    for(const m of src.matchAll(/"((?:[^"\\]|\\.)*)"/gu)){
      const value=m[1].replace(/\\u([0-9a-f]{4})/gi,(_,h)=>String.fromCharCode(parseInt(h,16)))
      const sink=/(?:toast|setText|setMessage|setTitle|setContentDescription|setContentTitle|setContentText|setPositiveButton|setNegativeButton|setNeutralButton|Toast\.makeText)\((?:\w+,\s*)?$/.test(src.slice(Math.max(0,m.index-70),m.index))
      if(sink || /\p{Script=Han}/u.test(value)){checkText(value,name,false);scanned++}
    }
  }
  for(const file of readdirSync(android,{recursive:true}).filter(f=>f.endsWith('.xml') && (f.startsWith('res/') || f==='AndroidManifest.xml'))){
    const xml=readFileSync(join(android,file),'utf8')
    for(const m of xml.matchAll(/(?:android:(?:contentDescription|text|hint|label)="|<string\b[^>]*>)([^<"]+)/g))if(!m[1].startsWith('@string/'))checkText(m[1],file)
  }
  assert(scanned>10)
})
test('原生静态约束：同步串行、清单复读、落盘、独立更新与确认后跳转',()=>{
  const app=nativeFile('KimiApp'),store=nativeFile('Store'),main=nativeFile('MainActivity')
  assert.match(app,/newSingleThreadExecutor/)
  assert.match(store,/Arrays\.equals\(next\.manifest,\s*fetch\(MANIFEST/)
  assert.match(store,/Cache\.commit/);assert.match(nativeFile('Cache'),/getFD\(\)\.sync\(\)/)
  assert.match(store,/next\.rev\.advances/)
  for(const token of ['getPackageName().equals','releases/tag/standalone-v','url.equals','versionCode','setPositiveButton','check(true)','check(false)'])assert(main.includes(token),token)
  assert.doesNotMatch(main,/ACTION_INSTALL_PACKAGE|REQUEST_INSTALL_PACKAGES/)
})
