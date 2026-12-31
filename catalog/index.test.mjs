import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {ability, buildCatalog, chinese, teamCodes} from './index.mjs'

test('中文化保留数值，拒收外文、标签及未知模板',()=>{
  assert.equal(chinese('K/DA纹章'), '虚拟女团纹章')
  assert.equal(chinese('Drop II'),'节拍爆发二级')
  assert.equal(chinese('(2)37 %i:scaleArmor%%i:scaleMR%'),'(2)37 护甲和魔抗')
  for (const value of ['原始DA_Ahri19','中文<row>','中文%i:new%','@金币@','']) assert.throws(()=>chinese(value))
})

test('仅接受公告中两项技能热修的前值或后值',()=>{
  for (const [key,name,old,next,effect] of [
    ['DA_Annie19','就是我们点的火','325/375/525','300/350/475','护盾'],
    ['DA_Jax19','瞬间上头','200/300/480','190/285/450','魔法伤害']
  ]) {
    const render = number=>ability({key,ability:{name,description:`${number} %i:scaleAP%${effect}`}})
    assert.equal(render(old),render(next))
    assert.ok(render(old).includes(next))
    assert.throws(()=>render('不匹配'),/冲突/)
  }
})

test('相同出场集合不猜测，重复副本可区分，填充位不当作弈子',()=>{
  const ids = new Map([['甲','1'],['乙','2']])
  function verify(teamCode,indices) {
    const row = {teamCode,units:indices.map(champion=>({champion}))}
    return teamCodes({tables:{champions:[{key:'甲'},{key:'乙'}]},value:{comps:[row]}},{},ids)
  }
  assert.equal(verify('0244740b'+'000'.repeat(8)+'TFTSet19',[0,1]).codes.size,0)
  assert.deepEqual(verify('0244740b447'+'000'.repeat(7)+'TFTSet19',[0,1,1]).codes,new Map([['2','447'],['1','40b']]))
  assert.equal(verify('格式错误',[0]).rejected.length,1)
})

test('非正式补丁在请求腾讯前拦截',async()=>{
  await assert.rejects(buildCatalog({comps:{value:{generation:{set:19,patch:'19.2-PBE'}}}}),/补丁/)
})

test('全球实采快照与腾讯正式静态表联合验收',{skip:!process.env.CATALOG_OP_FILE},async()=>{
  const p = JSON.parse(await readFile(process.env.CATALOG_OP_FILE,'utf8'))
  // 每次重试单独捕获输出，避免将中断的响应前缀拼到下一份 JSON 上。
  const get = async url => {
    for (let attempt=1; ; attempt++) {
      try { return (await promisify(execFile)('curl',['-fsS','--max-time','20',url])).stdout }
      catch (error) { if (attempt===4 || ![7,18,28,35,56].includes(error.code)) throw error }
    }
  }
  const d = await buildCatalog({...p,get})
  assert.deepEqual([d.champions.length,d.items.length,d.traits.length,d.augments.length],[102,175,50,361])
  assert.equal(d.icons.size,688)
  assert.equal(d.champions.filter(x=>x.special).length,8)
  const parts = d.items.filter(i=>i.category==='散件')
  assert.equal(parts.length,10)
  for (const part of parts) assert.equal(d.items.filter(i=>i.components.includes(part.id)).length,10)
  assert.equal(new Set(d.items.map(i=>i.trait).filter(Boolean)).size,22)
  assert.ok(d.augments.every(x=>!x.stages.length && x.name!=='巨星能量'))
  assert.equal(d.augments.filter(x=>x.grade!=='未评级').length,p.augments.augments.length)
  const {samples,rejected,codes} = teamCodes(p.comps,p.details,d.lookup.champions)
  assert.equal(samples.main,p.comps.value.comps.length)
  assert.equal(samples.variants,Object.values(p.details).flatMap(x=>x.guide.variants).length)
  assert.deepEqual(rejected,[])
  assert.equal(codes.size,new Set(codes.values()).size)
  assert.ok(codes.size>0)
})
