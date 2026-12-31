import { concurrent, requireData as check } from './shared.mjs'

const base = 'https://op.gg/zh-cn/tft/meta-trends/'
const sections = {champion:'champions',item:'items',synergy:'traits',augments:'augments'}

// 仅解析页面序列化的数据记录，不执行脚本或反序列化组件。
export function parsePage(html, tab) {
  const segments = []
  for (const m of html.toString().matchAll(/self\.__next_f\.push\((\[.*?\])\)<\/script>/gs)) {
    const [kind, text] = JSON.parse(m[1])
    if (kind === 1 && typeof text === 'string') segments.push(text)
  }
  const hits = []
  function visit(node) {
    if (!node || typeof node !== 'object') return
    if (tab === 'comps' ? node.payload?.tables && node.payload.value?.generation : node.tab === tab && node.context && node.metadata) {
      hits.push(node)
      return
    }
    for (const value of Object.values(node)) visit(value)
  }
  for (const line of segments.join('').split('\n')) {
    if (!/^[a-f0-9]+:[\[{]/.test(line)) continue
    if (!line.includes(tab === 'comps' ? '"generation":' : `"tab":"${tab}"`)) continue
    visit(JSON.parse(line.slice(line.indexOf(':') + 1)))
  }
  check(hits.length === 1, `页面结构异常：${tab} ${hits.length}`)
  return hits[0]
}

function sameRun(g, expected) {
  return ['set','patch','runId','artifactVersion'].every(k => g[k] === expected[k])
}
function sameScope(f, hours) {
  return f.region === 'global' && f.tier === 'PLATINUM+' && f.window === hours
}
export function validateBoard(page, hours, expected) {
  const {value:v} = page.payload
  const g = v.generation
  check(page.locale === 'zh-cn' && v.status === 'ready' && v.source === 'v4' && v.comps.length && v.metadata.sliceApplied && v.metadata.gameCount > 0 && sameScope(v.filters,hours), '榜单口径不完整')
  check(Number.isSafeInteger(g.set) && g.set > 0 && new RegExp(`^${g.set}\\.[1-9]\\d*[a-z]?$`).test(g.patch) && /^\d{8}T\d{6}Z$/.test(g.runId) && new RegExp(`^set${g.set}-v[0-9]+$`).test(g.artifactVersion), '榜单版本异常')
  check(page.statsVersions.length === 1 && page.statsVersions[0] === g.patch && (!expected || sameRun(g,expected)), '榜单批次切换')
  check(new Set(v.comps.map(c=>c.id)).size === v.comps.length && v.comps.every(c=>/^[a-f0-9]{32}$/.test(c.id)), '阵容键异常')
  return g
}
export function validateTab(d, tab, {set,patch}) {
  const c = d.context, key = sections[tab]
  check(c.locale === 'zh-cn' && c.apiLocale === 'zh_CN' && c.status === 'ready' && c.region === 'global' && c.tier === 'ALL' && c.season === set && c.version === patch && c.versions.length === 1 && c.versions[0] === patch, '图鉴版本冲突：'+tab)
  check((c.queueId === null || c.queueId === 1100) && c.queues.length === 1 && c.queues[0].id === 1100 && c.queues[0].queueType === 'RANKED_TFT', '图鉴队列冲突')
  check(d.tab === tab && d.sectionStatus[key] === 'ready' && d[key].length && d.metadata[key].length, '图鉴不完整：'+tab)
  if (tab === 'augments') check(d.augments.every(a=>a.sourceVersion === patch), '强化评级混版')
  if (tab === 'champion') check(d.sectionStatus.recommendations === 'ready' && d.recommendations.length, '英雄出装缺失')
  return d
}
export async function readBoard(get) {
  const page = parsePage(await get(base+'comps'),'comps')
  validateBoard(page,72)
  return page.payload
}
export async function collectOp(get) {
  const comps = await readBoard(get)
  const g = comps.value.generation
  const data = {comps,windows:[comps.value],details:{}}
  await concurrent([...Object.keys(sections),24,48],3,async tab=>{
    if (typeof tab === 'string') {
      data[tab] = validateTab(parsePage(await get(base+tab),tab),tab,g)
    } else {
      const page = parsePage(await get(`${base}comps?region=global&tier=PLATINUM%2B&window=${tab}`),'comps')
      validateBoard(page,tab,g)
      data.windows.push(page.payload.value)
    }
  })
  data.windows.sort((a,b)=>b.filters.window-a.filters.window)
  await concurrent(comps.value.comps,3,async row=>{
    const params = new URLSearchParams({deckId:row.id,region:'global',tier:'PLATINUM+',window:72,version:g.artifactVersion,runId:g.runId})
    const page = parsePage(await get(base+'comps?'+params),'comps')
    validateBoard(page,72,g)
    const d = page.initialDetail?.data
    check(page.initialDeckId === row.id && page.initialDetail?.locale === 'zh-cn' && d?.comp.id === row.id && d.comp.teamCode === row.teamCode && sameRun(d.generation,g) && sameScope(d.filters,72), '攻略与榜单不匹配：'+row.id)
    data.details[row.id] = d
  })
  return data
}
