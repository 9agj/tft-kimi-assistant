import icons from './icons.js'
import { reader } from './snapshot.js'
import { matches, compare, grades, lineup, newGame, recommend, solve, missing } from './model.js'

const $ = (q) => document.querySelector(q)
const header = $('header'),
  main = $('main'),
  nav = $('nav'),
  settings = $('dialog'),
  output = $('output')
const overlay = location.pathname.endsWith('/overlay.html')
const bridge = window.Kimi
const pages = ['阵容', '装备', '求解器', '英雄', '强化', '羁绊']
const keys = ['comps', 'items', 'solver', 'champions', 'augments', 'traits']
const tabs = ['总览', '攻略', '英雄', '装备', '过渡', '变阵', '趋势', '克制']
const floating = ['站位', '装备', '过渡', '变阵', '开局', '攻略', '强化', '工具']
const rarity = { Silver: '银色', Gold: '金色', Prismatic: '棱彩' }
const urls = new Map()
const selected = new URLSearchParams(location.search).get('comp')
let data,
  index,
  rating,
  activeKey,
  game = newGame(),
  plan = newPlan(),
  flashTimer,
  syncTimer
let current = overlay ? selected : null,
  tab = overlay ? '站位' : '总览',
  message = '',
  busy = true,
  syncing = false
let page = Math.max(0, keys.indexOf(readPref('kimi-tab'))),
  listScroll = 0,
  overlayGrade = '全部'
let filters = pages.map(defaultFilters)
function defaultFilters() {
  return { query: '', sort: '综合', category: '全部', special: false, stars: false }
}
function newPlan() {
  return { units: new Set(), traits: new Set(), emblems: new Map(), size: 8, results: null }
}
function readPref(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    toast('设备存储不可用，仅本次生效')
  }
}
function favorites() {
  try {
    const old = JSON.parse(readPref('kimi-favorites'))
    const values = old?.state?.favorites ?? old
    return new Set(Array.isArray(values) ? values.filter((id) => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}
const stars = favorites()
function el(tag, cls, ...children) {
  const node = document.createElement(tag)
  node.className = cls
  node.append(...children.filter((c) => c != null && c !== false))
  return node
}
const row = (...kids) => el('div', 'row', ...kids)
const note = (text) => el('p', 'note', text)
const heading = (text) => el('h2', '', text)
const wrap = (...kids) => el('div', 'wrap', ...kids)
function svg([name, attrs, children = []]) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
  node.setAttribute('aria-hidden', 'true')
  node.append(...children.map(svg))
  return node
}
function button(label, fn, cls = '', pressed) {
  const node = el('button', cls, label)
  node.onclick = fn
  if (pressed != null) node.setAttribute('aria-pressed', pressed)
  return node
}
function iconButton(label, name, fn, pressed) {
  const node = button(svg(icons[name]), fn, 'symbol', pressed)
  node.setAttribute('aria-label', label)
  return node
}
function select(label, list, value, fn) {
  if (overlay) {
    const i = list.indexOf(value)
    const prev = button('−', () => fn(list[i - 1])),
      next = button('+', () => fn(list[i + 1]))
    prev.disabled = i <= 0
    next.disabled = i === list.length - 1
    prev.setAttribute('aria-label', '减少' + label)
    next.setAttribute('aria-label', '增加' + label)
    return row(prev, value, next)
  }
  const node = el('select', '')
  node.setAttribute('aria-label', label)
  for (const v of list) node.add(new Option(v, v))
  node.value = value
  node.onchange = () => fn(node.value)
  return node
}
function fold(title, content) {
  return el('details', '', el('summary', '', title), content)
}
function toggle(set, id) {
  if (!set.delete(id)) set.add(id)
}
function toast(text) {
  clearTimeout(flashTimer)
  output.textContent = text
  flashTimer = setTimeout(() => (output.textContent = ''), 3000)
}
function picture(entity) {
  const img = el('img', 'portrait')
  img.src = urls.get(entity.icon)
  img.alt = entity.name
  img.loading = 'lazy'
  img.onerror = () => img.replaceWith(el('span', 'portrait', entity.name.slice(0, 2)))
  return img
}
function named(entity) {
  return el('span', 'named', picture(entity), entity.name)
}
function names(ids, table = 'champions') {
  return ids.map((id) => index[table].get(id).name)
}
function roster(ids, table = 'champions') {
  return wrap(...ids.map((id) => named(index[table].get(id))))
}
function stats(s) {
  if (!s) return note('暂无对局统计')
  const pct = (v) => (v * 100).toFixed(1) + '%'
  return el(
    'span',
    'metrics',
    ...[
      ['均排', s.avg.toFixed(2)],
      ['前四', pct(s.top4)],
      ['登场', pct(s.pick)],
      ['吃鸡', pct(s.win)],
      ['场次', s.count],
    ].map(([label, v]) => el('span', '', label, el('strong', '', v))),
  )
}
function star(c) {
  return iconButton(
    stars.has(c.id) ? '取消收藏' : '收藏阵容',
    'Star',
    () => {
      toggle(stars, c.id)
      save('kimi-favorites', JSON.stringify({ state: { favorites: [...stars] }, version: 0 }))
      render(true)
    },
    stars.has(c.id),
  )
}
function go(id, next = overlay ? '攻略' : '总览') {
  if (!current) listScroll = main.scrollTop
  current = id
  tab = next
  render()
}
function back() {
  if (settings.open) {
    settings.close()
    return true
  }
  if (picking) {
    picking = false
    render()
    return true
  }
  if (!overlay && current) {
    current = null
    render()
    main.scrollTop = listScroll
    return true
  }
  if (overlay && tab !== '站位') {
    tab = '站位'
    render()
    return true
  }
  return false
}
window.kimiBack = back
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && back()) event.preventDefault()
})
function sync() {
  if (syncing) return
  if (!bridge) {
    reload()
    return
  }
  syncing = true
  try {
    bridge.syncData()
    syncTimer = setTimeout(() => {
      syncing = false
      message = '同步超时，请检查网络后重试'
      render(true)
    }, 90000)
  } catch {
    syncing = false
    message = '无法启动同步，请稍后重试'
  }
  render(true)
}
window.addEventListener('kimi-sync-finished', (event) => {
  clearTimeout(syncTimer)
  syncing = false
  const result = event.detail
  message = typeof result?.message === 'string' ? result.message : '同步结束，未替换数据'
  if (result?.changed === true || !data) reload()
  else render(true)
})
function syncButton() {
  const btn = button(syncing ? '同步中…' : '检查并同步数据', sync, 'primary')
  btn.disabled = syncing || busy
  return btn
}
function showSettings() {
  let version = '2.0.0',
    status = ''
  try {
    if (bridge) {
      version = bridge.getVersion()
      const state = JSON.parse(bridge.getDataStatus())
      status = state.syncing
        ? '正在同步'
        : state.loading
          ? '正在载入'
          : typeof state.message === 'string'
            ? state.message
            : ''
    }
  } catch {
    status = '设备状态暂不可用'
  }
  const update = button('检查更新', () => {
    try {
      bridge.checkUpdate()
    } catch {
      toast('暂时无法检查更新')
    }
  })
  settings.replaceChildren(
    row(
      heading('设置与数据更新'),
      button('关闭', () => settings.close()),
    ),
    note(data ? `MetaTFT 正式服 ${data.patch}，${data.comps.length} 套阵容` : '暂无合格数据包'),
    note(data ? `生成时间 ${new Date(data.generatedAt).toLocaleString('zh-CN')}` : ''),
    note(message || status),
    syncButton(),
    heading('边玩边看'),
    note('在阵容详情点「悬浮查看」。首次使用需允许显示在其他应用上层。开局记录只保留在当前窗口。'),
    row(`基米助手 ${version}`, bridge ? update : note('网页模式')),
  )
  if (!settings.open) settings.showModal()
}
settings.onclick = (e) => {
  const r = settings.getBoundingClientRect()
  if (
    e.target === settings &&
    (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
  )
    settings.close()
}
function category(item) {
  if (item.name.includes('纹章')) return '转职'
  if (/radiant/i.test(item.id) || item.name.includes('光明')) return '光明'
  if (/artifact|ornn/i.test(item.id) || item.name.includes('神器')) return '神器'
  return item.components.length ? '核心' : parts.has(item.id) ? '散件' : '其他'
}
let parts = new Set()
function catalogEntry(key, e) {
  const body = el('section', '')
  let suffix = ''
  if (key === 'champions') {
    suffix = `${e.cost} 费${e.shopUnit === false ? ' · 特殊' : ''}`
    body.append(roster(e.traits, 'traits'), note(e.ability || '暂无技能说明'), stats(e.stats))
    const gear = data.comps
      .flatMap((c) => c.builds)
      .filter((b) => b.unit === e.id)
      .sort((a, b) => b.count - a.count)
    if (gear.length)
      body.append(heading('常见出装'), ...gear.slice(0, 3).map((b) => roster(b.items, 'items')))
  } else {
    body.append(note(e.description))
    if (key === 'items') {
      suffix = category(e)
      body.append(stats(e.stats))
      const recipes = data.items.filter((i) => i.components.includes(e.id))
      if (e.components.length) body.append(heading('合成材料'), roster(e.components, 'items'))
      if (recipes.length) body.append(heading('可合成'), wrap(...recipes.map(named)))
      const users = new Set(
        data.comps.flatMap((c) => c.builds.filter((b) => b.items.includes(e.id)).map((b) => b.unit)),
      )
      if (users.size) body.append(heading('常用英雄'), roster([...users]))
    } else if (key === 'traits') {
      suffix = e.thresholds.join(' / ')
      body.append(wrap(...data.champions.filter((c) => c.traits.includes(e.id)).map(named)))
    } else suffix = rarity[e.rarity]
  }
  return fold(row(picture(e), el('b', 'grow', e.name), el('small', '', suffix)), body)
}
function card(c) {
  const open = button(
    row(el('b', 'grade', rating.get(c.id)), el('strong', 'grow', c.name)),
    () => go(c.id),
    'open',
  )
  open.append(
    el('span', 'lineup', ...c.units.map((id) => picture(index.champions.get(id)))),
    stats(c.stats),
  )
  return el('article', '', open, star(c))
}
function catalog() {
  const key = keys[page],
    f = filters[page],
    comps = key === 'comps'
  const search = el('input', 'grow')
  search.type = 'search'
  search.value = f.query
  search.placeholder = comps ? '搜阵容、英雄、羁绊或拼音' : `搜索${pages[page]}或拼音`
  search.setAttribute('aria-label', search.placeholder)
  const controls = wrap(
    search,
    button('重置', () => {
      filters[page] = defaultFilters()
      render()
    }),
  )
  const choices = {
    comps: ['S', 'A', 'B', 'C'],
    items: ['核心', '散件', '光明', '神器', '转职', '其他'],
    champions: ['1费', '2费', '3费', '4费', '5费以上'],
    augments: Object.values(rarity),
  }
  const results = el('div', 'results')
  function draw() {
    const rows = data[key].filter((e) => {
      if (comps && f.stars && !stars.has(e.id)) return false
      if (key === 'champions' && !f.special && e.shopUnit === false) return false
      if (f.category !== '全部') {
        const cat = comps
          ? rating.get(e.id)
          : key === 'items'
            ? category(e)
            : key === 'champions'
              ? e.cost >= 5
                ? '5费以上'
                : `${e.cost}费`
              : rarity[e.rarity]
        if (f.category !== cat) return false
      }
      return matches(f.query, [e.name, ...names(e.units || []), ...names(e.traits || [], 'traits')])
    })
    results.replaceChildren(note(`${rows.length} / ${data[key].length} 条`))
    if (!rows.length) {
      results.append(heading('没有匹配的结果'), note('换个名字或重置筛选'))
      return
    }
    if (comps || key === 'items' || key === 'champions') rows.sort(compare(f.sort))
    if (comps) {
      const low = rows.filter((c) => c.stats.pick < 0.01)
      results.append(...rows.filter((c) => c.stats.pick >= 0.01).map(card))
      if (low.length)
        results.append(fold(`低登场率（不足 1%） ${low.length}`, el('div', '', ...low.map(card))))
    } else results.append(el('div', 'catalog', ...rows.map((e) => catalogEntry(key, e))))
  }
  search.oninput = () => {
    f.query = search.value
    draw()
  }
  if (choices[key])
    controls.append(
      select('分类筛选', ['全部', ...choices[key]], f.category, (v) => {
        f.category = v
        draw()
      }),
    )
  if (comps || key === 'items' || key === 'champions')
    controls.append(
      select('排序', ['综合', '登场', '影响'], f.sort, (v) => {
        f.sort = v
        draw()
      }),
    )
  if (comps)
    controls.append(
      button(
        '收藏',
        () => {
          f.stars = !f.stars
          render()
        },
        '',
        f.stars,
      ),
    )
  if (key === 'champions')
    controls.append(
      button(
        '特殊单位',
        () => {
          f.special = !f.special
          render()
        },
        '',
        f.special,
      ),
    )
  if (key === 'augments') controls.append(note('暂无阶段与评级数据，按稀有度筛选。'))
  if (comps) controls.append(note('本地评级按样本加权均排分四档，影响按均排排序。'))
  draw()
  main.append(controls, results)
}

function board(c) {
  const grid = el('div', 'board')
  for (let cell = 1; cell <= 28; cell++) {
    const p = c.positions.find((p) => p.cell === cell)
    const unit = p && index.champions.get(p.unit)
    grid.append(el('span', 'hex', unit && picture(unit), unit && el('small', '', unit.name)))
  }
  return el(
    'section',
    '',
    grid,
    note('按对局分布推算站位，上方为前排'),
    roster(c.traits, 'traits'),
    stats(c.stats),
  )
}
function countMap(map, entity, after = () => {}) {
  const n = map.get(entity.id) || 0
  function change(delta) {
    if (n + delta > 0) map.set(entity.id, n + delta)
    else map.delete(entity.id)
    after()
    render(true)
  }
  const minus = button('−', () => change(-1)),
    plus = button('+', () => change(1))
  minus.disabled = !n
  plus.disabled = n >= 99
  minus.setAttribute('aria-label', '减少' + entity.name)
  plus.setAttribute('aria-label', '增加' + entity.name)
  return row(named(entity), minus, el('b', '', n), plus)
}
function picks() {
  main.append(heading('开局记录'), note('按已有英雄、纹章和可合成装备匹配，不代表胜率。'))
  for (const { c, have, craft, emblem } of recommend(data, game).slice(0, 5)) {
    main.append(
      button(
        `${c.name}　${have}/${c.units.length} 人${craft ? '　可合成' : ''}${emblem ? '　有纹章' : ''}`,
        () => go(c.id),
        'wide',
      ),
    )
  }
  main.append(
    fold(
      '开局散件',
      el(
        'section',
        '',
        ...data.items.filter((i) => parts.has(i.id)).map((i) => countMap(game.parts, i)),
      ),
    ),
    fold('转职纹章', el('section', '', ...data.traits.map((i) => countMap(game.emblems, i)))),
  )
  for (const cost of [...new Set(data.champions.map((c) => c.cost))].sort((a, b) => a - b)) {
    const units = data.champions.filter((c) => c.cost === cost && c.shopUnit !== false)
    if (units.length)
      main.append(
        fold(`${cost} 费棋子`, el('section', '', ...units.map((u) => countMap(game.bought, u)))),
      )
  }
  main.append(
    button('重置本局', () => {
      game = newGame()
      render()
    }),
  )
}
function guide(c) {
  const locked = game.locked === c.id,
    pin = game.pin === c.id
  main.append(
    wrap(
      button(
        locked ? '解锁' : '锁阵',
        () => {
          game.locked = locked ? '' : c.id
          game.avoid.delete(c.id)
          render(true)
        },
        '',
        locked,
      ),
      button(
        pin ? '取消置顶' : '置顶',
        () => {
          game.pin = pin ? '' : c.id
          render(true)
        },
        '',
        pin,
      ),
      button(game.avoid.has(c.id) ? '恢复推荐' : '避同行', () => {
        toggle(game.avoid, c.id)
        if (locked) game.locked = ''
        render(true)
      }),
    ),
  )
  const ready = c.units.filter((id) => game.bought.has(id)).length
  main.append(
    heading(`成型 ${ready}/${c.units.length}`),
    note('根据阵容与手动记录整理，暂无文字攻略。'),
    note(`追三星：${names(c.stars).join('、') || '暂无数据'}`),
  )
  for (const id of c.units) {
    const n = game.bought.get(id) || 0
    main.append(countMap(game.bought, index.champions.get(id)))
    if (n >= 2)
      main.append(note(n >= 9 ? '可升三星' : n >= 3 ? `距三星还差 ${9 - n} 张` : '距二星还差 1 张'))
  }
  main.append(heading('装备与选秀'))
  const seen = new Set()
  for (const b of c.builds)
    for (const id of b.items) {
      const item = index.items.get(id)
      if (!item.components.length || seen.has(id)) continue
      seen.add(id)
      const need = missing(game.parts, item.components)
      main.append(row(named(item), need.length ? '还差 ' + names(need, 'items').join('、') : '可合成'))
    }
  if (!seen.size) main.append(note('暂无合成建议'))
}
function augments() {
  main.append(heading('本局强化'), note('各选最多 3 个。暂无阶段与评级数据。'))
  for (const [key, title] of [
    ['chosen', '已选'],
    ['choices', '候选'],
  ]) {
    main.append(
      heading(title),
      wrap(
        ...[...game[key]].map((id) =>
          button(index.augments.get(id).name + ' ×', () => {
            game[key].delete(id)
            render(true)
          }),
        ),
      ),
    )
  }
  for (const a of data.augments) {
    const choose = button('选用', () => {
      game.chosen.add(a.id)
      game.choices.clear()
      render(true)
    })
    const candidate = button(
      '候选',
      () => {
        toggle(game.choices, a.id)
        render(true)
      },
      '',
      game.choices.has(a.id),
    )
    choose.disabled = game.chosen.has(a.id) || game.chosen.size >= 3
    candidate.disabled = game.chosen.has(a.id) || (!game.choices.has(a.id) && game.choices.size >= 3)
    main.append(row(named(a), candidate, choose), note(a.description))
  }
}
function solver() {
  const run = button(
    '求解',
    () => {
      plan.results = solve(data, plan.units, plan.traits, plan.emblems, plan.size)
      render()
    },
    'primary',
  )
  main.append(
    heading('本地求解器'),
    note('固定英雄和目标羁绊，按激活数量优先搜索。结果为近似解。'),
    wrap(
      select(
        '人口',
        Array.from({ length: 12 }, (_, i) => `${i + 1} 人`),
        `${plan.size} 人`,
        (v) => {
          plan.size = parseInt(v)
          plan.results = null
          render()
        },
      ),
      run,
      button('清空', () => {
        plan = newPlan()
        render()
      }),
    ),
  )
  if (plan.results) {
    if (!plan.results.length) main.append(note('未找到符合条件的阵容，请减少锁定项或调整人口。'))
    for (const r of plan.results)
      main.append(
        el(
          'section',
          'solution',
          roster(r.team.map((u) => u.id)),
          note(r.active.map((t) => `${t.name} ${r.counts.get(t.id)}`).join('、') || '未激活羁绊'),
        ),
      )
  }
  const reset = () => {
    plan.results = null
  }
  for (const [title, items, values] of [
    ['固定英雄', data.champions.filter((c) => c.shopUnit !== false && c.cost > 0), plan.units],
    ['目标羁绊', data.traits, plan.traits],
  ]) {
    const choices = items.map((e) =>
      button(
        named(e),
        () => {
          toggle(values, e.id)
          reset()
          render(true)
        },
        '',
        values.has(e.id),
      ),
    )
    main.append(fold(`${title}（${values.size}）`, wrap(...choices)))
  }
  main.append(
    fold('纹章数量', el('section', '', ...data.traits.map((t) => countMap(plan.emblems, t, reset)))),
  )
}
function sample(s) {
  return note(`${s.count} 场，均排 ${s.avg.toFixed(2)}`)
}
function detail(c) {
  const strip = el(
    'div',
    'strip',
    ...(overlay ? floating : tabs).map((t) =>
      button(
        t,
        () => {
          tab = t
          render()
        },
        '',
        tab === t,
      ),
    ),
  )
  main.append(strip)
  strip.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  if (tab === '站位' || tab === '总览') {
    main.append(
      board(c),
      heading('成型英雄'),
      roster(c.units),
      note(`追三星：${names(c.stars).join('、') || '暂无数据'}`),
    )
  } else if (tab === '开局') picks()
  else if (tab === '攻略') guide(c)
  else if (tab === '强化') augments()
  else if (tab === '工具') solver()
  else if (tab === '英雄') {
    for (const id of c.units) main.append(catalogEntry('champions', index.champions.get(id)))
  } else {
    const list =
      c[{ 装备: 'builds', 过渡: 'early', 变阵: 'late', 克制: 'counters', 趋势: 'trends' }[tab]]
    if (!list.length) main.append(note(`暂无${tab}数据`))
    for (const entry of list) {
      if (tab === '装备')
        main.append(named(index.champions.get(entry.unit)), roster(entry.items, 'items'), sample(entry))
      else if (tab === '趋势') main.append(row(entry.day.slice(0, 10), sample(entry)))
      else if (tab === '克制')
        main.append(row(index.comps.get(entry.id).name, `差值 ${entry.delta.toFixed(2)}`))
      else main.append(heading(`${entry.level} 人口`), roster(entry.units), sample(entry))
    }
  }
  const code = lineup(data, c.units)
  const copy = button('复制阵容', async () => {
    try {
      if (bridge) bridge.copyText(code)
      else await navigator.clipboard.writeText(code)
      toast('已复制阵容')
    } catch {
      toast('无法复制，请检查剪贴板权限')
    }
  })
  copy.disabled = !code
  const open = button(
    '悬浮查看',
    () => {
      try {
        if (bridge) bridge.openOverlay(c.id, c.name)
        else window.open(`./overlay.html?comp=${encodeURIComponent(c.id)}`, '_blank', 'noopener')
      } catch {
        toast('请检查悬浮窗权限')
      }
    },
    'primary',
  )
  const actions = wrap(copy, !overlay && open, !code && note('缺少完整阵容码'))
  if (overlay) main.append(actions)
  else nav.append(actions)
}
let picking = false
function picker(c) {
  const choose = button(
    picking ? '收起阵容' : c ? `${rating.get(c.id)}　${c.name}　切换` : '选择阵容',
    () => {
      picking = !picking
      render()
    },
    'wide',
  )
  choose.setAttribute('aria-label', '选择阵容')
  choose.setAttribute('aria-expanded', picking)
  header.append(choose)
  if (picking) {
    const pool = data.comps.filter((r) => overlayGrade === '全部' || rating.get(r.id) === overlayGrade)
    main.append(
      wrap(
        ...['全部', 'S', 'A', 'B', 'C'].map((v) =>
          button(
            v,
            () => {
              overlayGrade = v
              render()
            },
            '',
            v === overlayGrade,
          ),
        ),
      ),
      note(`本地评级，${pool.length} 套阵容`),
    )
    for (const r of pool)
      main.append(
        button(
          `${rating.get(r.id)}　${r.name}`,
          () => {
            picking = false
            go(r.id, '站位')
          },
          'wide',
          r === c,
        ),
      )
    return
  }
  for (const [id, title] of [
    [game.locked, '返回锁阵'],
    [game.pin, '置顶'],
  ])
    if (id && id !== current) main.append(button(`${title}：${index.comps.get(id).name}`, () => go(id)))
}
function render(keep = false) {
  const scroll = keep ? main.scrollTop : 0
  const expanded = keep ? [...main.querySelectorAll('details')].map((d) => d.open) : []
  const c = index?.comps.get(current)
  header.replaceChildren()
  main.replaceChildren()
  nav.replaceChildren()
  if (settings.open) showSettings()
  if (!overlay) {
    if (c) header.append(iconButton('返回阵容', 'ArrowLeft', back), el('h1', 'grow', c.name), star(c))
    else
      header.append(
        svg(icons.Cat),
        el('h1', 'grow', '基米助手'),
        (data && el('small', '', `MetaTFT ${data.patch}`)) || '',
      )
    header.append(iconButton('设置与数据更新', 'Settings2', showSettings))
    if (!c)
      pages.forEach((title, i) => {
        const b = button(
          svg(icons[['Layers', 'Shield', 'Calculator', 'Swords', 'Sparkles', 'BookOpen'][i]]),
          () => {
            page = i
            save('kimi-tab', keys[i])
            render()
          },
          '',
          i === page,
        )
        b.append(title)
        nav.append(b)
      })
  } else if (data) picker(c)
  if (busy) main.append(note('正在核对本地数据…'))
  if (message) main.append(el('div', 'notice', message, !busy && button('重试', reload)))
  if (!data) {
    if (!busy)
      main.append(
        heading('暂无合格数据包'),
        note(overlay ? '请返回主界面同步数据。' : '连接网络后同步，再离线查看。'),
        ...(!overlay ? [syncButton()] : []),
      )
  } else if (picking) {
    main.scrollTop = 0
    document.body.scrollTop = 0
    return
  } else if (c) detail(c)
  else if (overlay) main.append(heading('找不到指定阵容'), note('请从上方重新选择阵容。'))
  else if (page === 2) solver()
  else catalog()
  main.querySelectorAll('details').forEach((d, i) => {
    if (expanded[i]) d.open = true
  })
  main.scrollTop = scroll
}
const refresh = reader(
  (next) => {
    busy = false
    message = next.cached
      ? '正在使用上次核验的离线数据'
      : next.volatile
        ? '设备存储不可用，仅本次可用'
        : ''
    if (next.notice) message = next.notice
    if (activeKey !== next.key) {
      for (const url of urls.values()) URL.revokeObjectURL(url)
      urls.clear()
      for (const [path, blob] of next.blobs) urls.set(path, URL.createObjectURL(blob))
      data = next.data
      activeKey = next.key
      plan = newPlan()
      game = newGame()
      index = Object.fromEntries(
        keys.filter((k) => k !== 'solver').map((k) => [k, new Map(data[k].map((e) => [e.id, e]))]),
      )
      parts = new Set(data.items.flatMap((i) => i.components))
      rating = grades(data.comps)
      if (overlay && current === null) current = data.comps[0].id
      if (!overlay && !index.comps.has(current)) current = null
    }
    render()
  },
  (reason) => {
    busy = false
    message = data ? '读取失败，保留上次核验的数据' : '无法读取或核验本地数据'
    if (reason === 'STALE') message = '收到较旧数据，继续使用已核验的较新版本'
    if (reason === 'CONFLICT') message = '同一时间的数据摘要冲突，已保留原版本'
    render(true)
  },
)
function reload() {
  busy = true
  message = ''
  render(true)
  void refresh()
}
document.body.classList.toggle('overlay', overlay)
if (!bridge && 'serviceWorker' in navigator)
  navigator.serviceWorker.register('./sw.js').catch(() => toast('当前浏览器不支持离线启动'))
reload()
