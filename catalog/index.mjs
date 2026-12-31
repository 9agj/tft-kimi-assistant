import { id, requireData as check } from '../server/shared.mjs'
import { validateTab } from '../server/op-source.mjs'

const root = 'https://game.gtimg.cn/images/lol/act/img/tft/'
const prefixes = [root, 'https://c-tft-api.op.gg/img/set/19/', 'https://tft-api.op.gg/api/v3/meta/augment-icons/']
const rarity = {silver:'白银',gold:'黄金',prismatic:'棱彩'}
const grade = {OP:'顶尖',S:'强势',A:'稳健',B:'进阶',C:'挑战',D:'挑战'}
const categories = {component:'散件',core:'核心',radiant:'光明',artifact:'神器',emblem:'转职',support:'辅助',misc:'其他',synergy:'羁绊道具'}
const symbols = {scaleAD:'物理加成',scaleAP:'法术加成',scaleArmor:'护甲',scaleMR:'魔抗',scaleAS:'攻击速度',scaleHealth:'生命值',scaleCrit:'暴击几率',scaleCritMult:'暴击伤害',scaleMana:'法力值',scaleManaRegen:'法力回复',scaleSV:'全能吸血',scaleDA:'伤害增幅',scaleDR:'伤害减免',goldCoins:'金币'}
const terms = new Map([
  ['K/DA','虚拟女团'],['KDA','虚拟女团'],['R&B(节奏布鲁斯)','节奏布鲁斯'],['R&B','节奏布鲁斯'],
  ['EMO，即情绪摇滚','情绪摇滚'],['EMO','情绪摇滚'],['幻翎BOYS','幻翎男团'],['8-Bit','8比特'],
  ['VILLAIN(反派)','反派'],['VILLAIN','反派'],['POP/STARS','流行巨星'],['DRUM GO DUM','鼓声轰鸣'],["I'LL SHOW YOU",'让你见识'],
  ['(WATCH ME)',''],['(FIRESTARTER)',''],['(GIRLS)',''],['A面','正面'],['B面','反面'],['X型','交叉型'],
  ['C位','核心'],['DD街区','刷新街区'],['D干','刷光'],['D个','刷个'],['刷新.exe','刷新程序'],['Drop','节拍爆发'],[' III','三级'],[' II','二级']
])

export function chinese(value, skill = false) {
  check(typeof value === 'string', '图鉴文本缺失')
  let text = value.replaceAll('<br>', '\n').replace(/(?<=[%\d])x/g,'×')
    .replace(/^%i:\w+%\s*(?=\+)/,'').replaceAll('%i:scaleArmor%%i:scaleMR%', '护甲和魔抗')
    .replaceAll('%i:scaleAD%%i:scaleAP%', '物理和法术加成')
    .replace(/%i:(\w+)%/g, (_, key) => {
      check(Object.hasOwn(symbols,key), '未识别的图鉴属性：'+key)
      return skill ? `（${symbols[key]}）` : symbols[key]
    })
  for (const [from,to] of terms) text = text.replaceAll(from,to)
  text = text.replace(/\n{2,}/g,'\n').trim()
  check(/\p{Script=Han}/u.test(text) && !/[\p{Script=Latin}<>@_$�{}]/u.test(text.normalize('NFKC')), '非中文或未解析的图鉴文本：'+text.slice(0,120))
  return text
}

// Riot 19.2 公告，12 月 18 日中期更新：仅修正两项，不能对其他版本套用。
// https://teamfighttactics.leagueoflegends.com/en-us/news/game-updates/teamfight-tactics-patch-19-2
const changes = {
  DA_Annie19:['325/375/525','300/350/475','护盾'],
  DA_Jax19:['200/300/480','190/285/450','魔法伤害']
}
export function ability(row) {
  let text = row.ability.description
  if (Object.hasOwn(changes,row.key)) {
    const [before,after,effect] = changes[row.key]
    const pattern = new RegExp(`(?<![\\d/])(${before}|${after}) %i:scaleAP%${effect}`, 'g')
    check(text.match(pattern)?.length === 1, '热修技能数值冲突：'+row.name)
    text = text.replace(pattern,`${after} %i:scaleAP%${effect}`)
  }
  const title = chinese(row.ability.name)
  const body = chinese(text,true)
  return body.startsWith(title+'：') ? body : title+'：'+body
}

// 阵容码与展示顺序无关。保留每套阵容的重复副本，双向唯一才接受。
export function teamCodes(comps, details, ids) {
  const units = new Map(), slots = new Map(), rejected = [], samples = {main:0,variants:0}
  function add(type, label, keys, code) {
    const parts = /^02([0-9a-f]{30})TFTSet19$/i.exec(code)?.[1].toLowerCase().match(/.../g).filter(x=>x!=='000')
    if (!parts?.length || parts.length !== keys?.length || keys.some(k=>!ids.has(k))) {
      rejected.push(label)
      return
    }
    const index = samples.main + samples.variants
    samples[type]++
    for (const [map,values] of [[units,keys],[slots,parts]]) for (const value of values) {
      if (!map.has(value)) map.set(value,[])
      map.get(value).push(index)
    }
  }
  for (const row of comps.value.comps) {
    add('main',row.id,row.units.map(u=>comps.tables.champions[u.champion]?.key),row.teamCode)
    const detail = details?.[row.id]
    if (!detail) continue
    check(['set','patch','artifactVersion','runId'].every(k=>detail.generation[k]===comps.value.generation[k]),'变阵版本冲突')
    detail.guide.variants.forEach((v,i)=>add('variants',`${row.id}:${i}`,v.units?.map(u=>u?.key),v.teamCode))
  }
  const group = map => Map.groupBy([...map.keys()],key=>map.get(key).join(','))
  const a = group(units), b = group(slots), codes = new Map()
  check(a.size===b.size && [...a].every(([key,list])=>list.length===b.get(key)?.length),'阵容码与阵容副本分布不符')
  for (const [signature,keys] of a) if (keys.length===1) codes.set(ids.get(keys[0]),b.get(signature)[0])
  return {codes,samples,rejected}
}

async function supplement(get, table) {
  const value = JSON.parse((await get(`${root}js/${table}.js`)).toString('utf8'))
  check(value.season==='2026.S19' && value.modeId==='1' && value.version==='16.24', '腾讯图鉴版本或模式冲突')
  return Object.values(value.data)
}

export async function buildCatalog({champion,item,synergy,augments,comps,details,get}) {
  const version = comps.value.generation
  check(version.set===19 && version.patch==='19.2b','未经核验的图鉴补丁')
  for (const [tab,page] of Object.entries({champion,item,synergy,augments})) validateTab(page,tab,version)
  const m = champion.metadata
  const [chess,hex] = await Promise.all(['chess','hex'].map(t=>supplement(get,t)))
  const base = {DA_Briar19:'83/125/210', DA_Lillia19:'330/400/600', DA_RenataGlasc19:'175/260/600', DA_Seraphine19_Indie:'520/780/1150'}
  for (const [key,number] of Object.entries(base)) {
    check(chess.find(x=>x.hero_EN_name===key)?.skillDetail.includes(number) && m.champions.find(x=>x.key===key)?.ability.description.includes(number),'正式基础补丁指纹不符')
  }
  const extras = chess.filter(x=>x.price==='0').map(x=>({key:x.hero_EN_name,name:x.displayName,cost:0,
    traits:[x.raceIds,x.jobIds].flatMap(s=>s.split(',').filter(Boolean).map(key=>({key}))),
    imageUrl:root+'champions/'+x.name,ability:{name:x.skillName,description:x.skillDetail}}))
  check(extras.length===8 && chess.length===102 && hex.length===361,'腾讯图鉴数量变化，需复核')
  const opAugments = new Set(augments.metadata.augments.map(x=>x.key))
  const added = hex.filter(x=>!opAugments.has(x.augments)).map(x=>{
    check(x.isShow==='1' && /^DA_(CountingStars|19_PyramidScheme_Level[2-8]|ComponentBuffet|HardCommit|19_ManagerCirclet)$/.test(x.augments),'腾讯新增强化未经核实')
    let description = x.description
    if (x.augments==='DA_CountingStars' && description==='获得<TFTCurveTable row="StartingGold"/>金币。每当你将1个弈子升至3星时，获得<TFTCurveTable row="GoldPer3Star"/>×你拥有的3星弈子数的金币。') {
      description='获得金币。每次将一个弈子升至3星时，按你拥有的3星弈子数量获得金币。'
    }
    return {key:x.augments,name:x.name,tier:({1:'silver',2:'gold',3:'prismatic'})[x.type],imageUrl:x.imgUrl,description}
  })
  // 巨星能量在官方 19.2 公告中已暂时禁用，静态元数据仍有该条目。
  const source = {champions:[...m.champions,...extras],items:m.items,traits:m.traits,
    augments:[...augments.metadata.augments,...added].filter(a=>a.key!=='DA_KDA19_StarPower')}
  check(source.champions.length===102 && source.items.length===175 && source.traits.length===50 && source.augments.length===361,'正式图鉴覆盖变化，需复核')
  const icons = new Map(), lookup = {}
  for (const [table,rows] of Object.entries(source)) {
    const keys = lookup[table] = new Map()
    for (const {key,imageUrl} of rows) {
      check(/^(DA|TFT)_\w+\+?$/.test(key) && !/pbe/i.test(key) && !keys.has(key),'非法或重复实体：'+key)
      const value = id(table,key)
      const url = new URL(imageUrl)
      check(!icons.has(value) && prefixes.some(p=>url.href.startsWith(p)) && !url.search && !url.hash,'图鉴图标地址异常：'+key)
      keys.set(key,value)
      icons.set(value,url.href)
    }
  }
  function ref(table,key) {
    const value = lookup[table].get(key)
    check(value,'图鉴关联缺失：'+key)
    return value
  }
  for (const [table,alias,key] of [['champions','DA_Ahri19','DA_19_Ahri'],['items','DA_Prodigy19_Emblem','TFT_Emblem_CHANGEME'],['items','DA_Consumable_TinyChampionDuplicator','TFT_Consumable_ChampionDuplicator_I']]) {
    check(!lookup[table].has(alias),'别名冲突')
    lookup[table].set(alias,ref(table,key))
  }
  for (const row of champion.champions) ref('champions',row.key)
  for (const row of item.items) ref('items',row.key)
  for (const row of synergy.traits) ref('traits',row.traitId)
  for (const row of chess) ref('champions',row.hero_EN_name)
  const common = (table,row) => ({id:ref(table,row.key),name:chinese(row.name),icon:''})
  const champions = source.champions.map(x=>{
    check([0,1,2,3,4,5,7].includes(x.cost) && (x.cost===0 || x.traits.length>0),'棋子费用或羁绊不完整')
    const traits = x.traits.map(t=>ref('traits',t.key))
    check(new Set(traits).size===traits.length,'棋子羁绊重复')
    return {...common('champions',x),cost:x.cost,traits,ability:ability(x),special:x.cost===0,builds:[]}
  })
  const traits = source.traits.map(x=>{
    const thresholds = x.styleLevels.map(z=>z.min).filter(n=>n!==0)
    check(thresholds.every((n,i)=>Number.isInteger(n) && n>(thresholds[i-1]??0)) && (!x.levels.length || (thresholds.length===x.levels.length && x.levels.every((l,i)=>thresholds[i]===l.count))),'羁绊层级异常：'+x.name)
    const expected = new Set(x.champions.map(c=>ref('champions',c.key)))
    check(champions.every(c=>c.special || c.traits.includes(ref('traits',x.key))===expected.has(c.id)),'羁绊成员冲突：'+x.name)
    const description = [x.description,...x.levels.map(l=>chinese(l.description))].filter(Boolean).join('\n')
    return {...common('traits',x),thresholds,description:chinese(description)}
  })
  const recipes = new Set(), parts = new Set(source.items.filter(x=>x.category==='component').map(x=>x.key))
  const items = source.items.map(x=>{
    check(Object.hasOwn(categories,x.category),'未知装备分类')
    const components = x.compositions.map(key=>{check(parts.has(key),'配方引用非散件');return ref('items',key)})
    if (components.length) {
      const pair = [...components].sort().join(':')
      check(components.length===2 && !parts.has(x.key) && !recipes.has(pair),'配方重复或异常')
      recipes.add(pair)
    }
    const description = [x.category!=='component' && x.statDescription,chinese(x.description)].filter(Boolean).join('\n')
    const result = {...common('items',x),category:categories[x.category],description:chinese(description),components}
    if (x.category==='emblem') {
      const key = ({TFT_Emblem_CHANGEME:'DA_Prodigy19',DA_IllBeats19_Emblem:'DA_Illbeats19',DA_Oceansong19_Emblem:'DA_OceanSong19'})[x.key] ?? x.key.replace(/_Emblem$/,'')
      result.trait = ref('traits',key)
      check(result.name===traits.find(t=>t.id===result.trait).name+'纹章','纹章与羁绊冲突')
    }
    return result
  })
  check(parts.size===10 && recipes.size===55 && items.filter(x=>x.trait).length===22,'合成配方或纹章不完整')
  const ratings = new Map()
  for (const row of augments.augments) {
    check(Object.hasOwn(grade,row.opTier) && !ratings.has(row.key) && lookup.augments.has(row.key),'强化评级异常')
    ratings.set(row.key,grade[row.opTier])
  }
  const runes = source.augments.map(x=>{
    check(Object.hasOwn(rarity,x.tier),'强化稀有度异常')
    return {...common('augments',x),description:chinese(x.description),rarity:rarity[x.tier],stages:[],grade:ratings.get(x.key)??'未评级'}
  })
  const {codes,rejected} = teamCodes(comps,details,lookup.champions)
  check(!rejected.length,'阵容码样本异常：'+rejected.join('、'))
  return {champions,items,traits,augments:runes,lookup,icons,codes}
}
