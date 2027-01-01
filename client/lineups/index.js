import { openSolver } from '../solver.js'
import { el, icon, pct, num } from '../shell/ui.js'
import {
  boards,
  boardCells,
  orders,
  key,
  grade,
  chinese,
  rank,
  partition,
  changes,
  periods,
  copyValue,
} from './model.js'
import './lineups.css'

const div = (cls, ...kids) => el('div', { class: cls }, kids)
const btn = (text, onclick, attrs = {}) =>
  el('button', { type: 'button', onclick, ...attrs }, text)
const note = (text) => el('p', { class: 'lu-note' }, text)
const bold = (text) => el('strong', {}, text)
const title = (text) => el('h3', {}, text)
const label = (c) => chinese(c?.name, '未命名')
const count = (x) =>
  Number.isSafeInteger(x) && x >= 0 ? x.toLocaleString('zh-CN') : '—'
const sample = (x) =>
  [
    Number.isFinite(x.count) ? count(x.count) + ' 场' : '',
    Number.isFinite(x.avg) ? '均排 ' + num(x.avg) : '',
  ]
    .filter(Boolean)
    .join(' · ')
const select = (name, items, value, change) =>
  el(
    'select',
    { 'aria-label': name, onchange: (e) => change(e.target.value) },
    Object.entries(items).map(([id, text]) =>
      el('option', { value: id, selected: id === value }, text),
    ),
  )
const portrait = (entity, size) =>
  icon({ ...entity, name: label(entity) }, size)
const metrics = (c) => [
  num(c.stats.avg),
  pct(c.stats.top4),
  pct(c.stats.win),
  pct(c.stats.pick, 2),
  count(c.stats.count),
]
const headings = ['均排', '前四率', '登顶率', '选取率', '场次']
const stats = (c) =>
  div(
    'lu-stats',
    metrics(c).map((v, i) => div('', headings[i], bold(v))),
  )
const route = (c) => ({ tab: 'comps', id: c.id, source: c.source })

export function render(ctx) {
  const { state: s, route: r, data, go, refresh } = ctx
  const tables = {}
  for (const t of ['champions', 'items', 'traits', 'comps'])
    tables[t] = new Map(
      data[t]
        .filter((x) => x.source === ctx.source)
        .map((x) => [t === 'comps' ? key(x) : x.id, x]),
    )
  const unit = (id) => tables.champions.get(id)
  const names = (ids) => ids.map((id) => label(unit(id)))
  const update = (patch, top = false) => {
    Object.assign(s, patch)
    refresh(top)
  }
  const favorite = (c) =>
    btn(ctx.isFavorite(c) ? '已收藏' : '收藏', () => ctx.toggleFavorite(c), {
      'aria-pressed': ctx.isFavorite(c),
      'aria-label': (ctx.isFavorite(c) ? '取消收藏' : '收藏') + label(c),
    })
  const link = (id, t = 'champions') => {
    const row = tables[t].get(id)
    return (
      row &&
      btn([portrait(row, 28), label(row)], () => go({ tab: t, id }), {
        class: 'lu-link',
      })
    )
  }
  const group = (ids, t) =>
    div(
      'lu-links',
      ids.map((id) => link(id, t)),
    )
  const page = { ctx, s, tables, unit, names, update, favorite, group, link }
  if (!r.id && !r.pair) return listing(page)
  if (r.pair) {
    const a = tables.comps.get(r.compare),
      b = tables.comps.get(r.pair)
    return a && b
      ? comparison(a, b, ctx, names)
      : div('lu', note('阵容已更新，请重新选择。'), btn('返回列表', ctx.back))
  }
  const c = tables.comps.get(key(r))
  if (!c)
    return div(
      'lu',
      note('当前榜单找不到这套阵容。'),
      btn('返回阵容列表', ctx.back),
    )
  return detail(page, c)
}

function listing({ ctx, s, tables, unit, names, update, favorite }) {
  const source = ctx.source
  const selected = tables.comps.get(ctx.route.compare ?? s.compare)
  const rows = ctx.data.comps.filter(
    (c) =>
      c.source === source &&
      (!s.grade || grade(c) === s.grade) &&
      (!s.saved || ctx.isFavorite(c)) &&
      (!s.q ||
        ctx.match([
          label(c),
          ...names(c.units),
          ...c.traits.map((id) => label(tables.traits.get(id))),
        ])),
  )
  const sorted = rank(rows, s.order ?? 'raw')
  const { regular, rare } = partition(sorted)
  const available = [
    ...new Set(ctx.data.comps.filter((c) => c.source === source).map(grade)),
  ]
  const filters = div(
    'lu-filter',
    select(
      '筛选评级',
      { '': '全部评级', ...Object.fromEntries(available.map((g) => [g, g])) },
      s.grade || '',
      (v) => update({ grade: v }, true),
    ),
    select('排序方式', orders, s.order || 'raw', (v) =>
      update({ order: v }, true),
    ),
    btn('收藏', () => update({ saved: !s.saved }, true), {
      'aria-label': '仅看收藏',
      'aria-pressed': !!s.saved,
    }),
  )
  function row(c) {
    const picked = selected === c
    const roster = c.units.slice(0, 5)
    const name = label(c)
      .split(/(?=[· ])/)
      .map((part) => el('i', {}, part))
    const summary = div(
      'lu-summary',
      div(
        'lu-name',
        div('lu-head', el('span', {}, grade(c)), bold(name)),
        div(
          'lu-core',
          roster.map((id) => portrait(unit(id), 32)),
          c.units.length > roster.length &&
            el('span', {}, `另 ${c.units.length - roster.length} 人`),
        ),
      ),
    )
    const fields = [0, 1, 3]
    const chosen = headings.indexOf(orders[s.order])
    if (chosen === 2 || chosen === 4) fields[1] = chosen
    const values = metrics(c)
    const brief = div(
      'lu-brief',
      fields.map((i) => el('span', {}, headings[i], bold(values[i]))),
    )
    return div(
      'lu-row',
      btn([summary, brief], () => ctx.go(route(c)), { class: 'lu-open' }),
      div(
        'lu-tools',
        favorite(c),
        btn(
          picked ? '取消' : selected ? '对照' : '比较',
          () =>
            picked
              ? update({ compare: null })
              : selected
                ? ctx.go({
                    tab: 'comps',
                    pair: key(c),
                    compare: key(selected),
                    title: '阵容对照',
                  })
                : update({ compare: key(c) }),
          { 'aria-pressed': picked },
        ),
      ),
    )
  }
  const expanded = s.rare ?? true
  return div(
    'lu',
    filters,
    selected &&
      div(
        'lu-flex',
        bold('已选 ' + label(selected)),
        btn('取消比较', () => update({ compare: null })),
      ),
    div(
      'lu-info',
      el('span', {}, `共 ${rows.length} 套`),
      el('span', {}, selected ? '再选一套对照' : `低登场 ${rare.length} 套`),
    ),
    rare.length > 0 &&
      btn(
        `选取率不足 1%（${rare.length} 套） ${expanded ? '隐藏' : '显示'}`,
        () => update({ rare: !expanded }),
        { class: 'lu-rare', 'aria-expanded': expanded },
      ),
    div('lu-list', (expanded ? sorted : regular).map(row)),
    !rows.length &&
      div(
        'lu-empty',
        note(
          s.saved
            ? '这个榜单没有符合条件的收藏。'
            : '没有匹配的阵容，请换个关键词。',
        ),
        btn('清除筛选', () =>
          update({ q: '', grade: '', saved: false, rare: null }, true),
        ),
      ),
  )
}
function comparison(a, b, ctx, names) {
  const duo = [a, b],
    diff = changes(a.units, b.units)
  const line = (name, values) =>
    div(
      'lu-line',
      bold(name),
      values.map((x) => div('', x)),
    )
  return div(
    'lu',
    div('lu-flex', title('阵容对照'), btn('返回列表', ctx.back)),
    line(
      '阵容',
      duo.map((c) => btn(label(c), () => ctx.go(route(c)))),
    ),
    line(
      '来源',
      duo.map((c) => boards[c.source]),
    ),
    line('评级', duo.map(grade)),
    headings.map((h, i) =>
      line(
        h,
        duo.map((c) => metrics(c)[i]),
      ),
    ),
    line(
      '独有',
      [diff.out, diff.into].map((ids) => names(ids).join('、') || '无'),
    ),
    line(
      '追三',
      duo.map((c) => names(c.stars).join('、') || '未提供'),
    ),
    line(
      '运营',
      duo.map((c) => chinese(c.tips, '未提供')),
    ),
  )
}

function detail(p, c) {
  const { ctx, s, names, update, favorite, group } = p
  const value = copyValue(c, names(c.units))
  const sections = {
    站位: formation,
    过渡: () => options(p, c, 'early'),
    变阵: () => options(p, c, 'late'),
    克制: counters,
    趋势: trends,
  }
  const active = Object.hasOwn(sections, s.section) ? s.section : '站位'
  return div(
    'lu lu-detail',
    div('lu-flex', bold(`${boards[c.source]} · ${grade(c)}`), favorite(c)),
    stats(c),
    div(
      'lu-tabs',
      Object.keys(sections).map((t) =>
        btn(t, () => update({ section: t }), { 'aria-pressed': active === t }),
      ),
    ),
    sections[active](p, c),
    div(
      'lu-actions',
      btn(value === c.code ? '复制阵容码' : '复制名单', () => ctx.copy(value)),
      btn('打开求解器', openSolver),
      btn('悬浮查看', () => ctx.overlay(c)),
    ),
    buildList(p, c),
    title('运营信息'),
    note(chinese(c.tips, '原站未提供运营信息。')),
    title('追三星'),
    c.stars.length ? group(c.stars) : note('本榜暂无追星建议。'),
    title('成型阵容'),
    group(c.units),
    title('羁绊'),
    group(c.traits, 'traits'),
  )
}

function buildList({ s, link, group, update }, c) {
  if (!c.builds.length) return null
  const limit = s.limit ?? 8
  return el(
    'details',
    { open: limit > 8 ? '' : null },
    el('summary', {}, `原站英雄配装（${c.builds.length}）`),
    note('独立配装记录，不代表棋盘上的携带情况。'),
    c.builds
      .slice(0, limit)
      .map((b) =>
        div(
          'lu-build',
          link(b.unit),
          group(b.items, 'items'),
          sample(b) && note(sample(b)),
        ),
      ),
    c.builds.length > limit &&
      btn('查看更多配装', () => update({ limit: limit + 12 })),
  )
}
function formation({ s, unit, update, link, group, tables }, c) {
  const cells = boardCells(c.positions, tables)
  if (!cells)
    return div(
      'lu-field',
      note('原站未提供可核实的逐格站位，仅显示阵容名单。'),
      group(c.units),
      c.distributions?.length > 0 &&
        el(
          'details',
          {},
          el('summary', {}, '原站格号与出现次数'),
          note('各棋子的分布独立统计，不代表同时站位。'),
          c.distributions.map((d) =>
            div(
              'lu-build',
              link(d.unit),
              div(
                'lu-links',
                d.cells
                  .filter(
                    (x) =>
                      Number.isInteger(x.rawCell) &&
                      Number.isSafeInteger(x.count),
                  )
                  .map((x) =>
                    el('span', {}, `格 ${x.rawCell}：${count(x.count)} 次`),
                  ),
              ),
            ),
          ),
        ),
    )
  const selected = cells.find((pos) => pos && pos.cell === s.cell)
  function pick(pos) {
    const hero = unit(pos.unit)
    const equipment = pos.items.map((id) => tables.items.get(id))
    const description = [
      `第${Math.ceil(pos.cell / 7)}排第${((pos.cell - 1) % 7) + 1}列`,
      label(hero),
      ...equipment.map(label),
    ].join('，')
    return btn(
      [
        portrait(hero, 42),
        equipment.length > 0 &&
          div(
            'lu-gear',
            equipment.map((item) => portrait(item, 14)),
          ),
      ],
      () => update({ cell: pos.cell }),
      {
        class: 'lu-piece',
        'aria-label': description,
        'aria-pressed': selected === pos,
      },
    )
  }
  return div(
    'lu-field',
    note('原站站位，点棋子查看该格装备。'),
    div(
      'lu-grid',
      cells.map((pos, i) =>
        el('div', { class: 'lu-cell', 'data-cell': i + 1 }, pos && pick(pos)),
      ),
    ),
    selected && [
      div(
        'lu-flex',
        link(selected.unit),
        bold(
          `第${Math.ceil(selected.cell / 7)}排第${((selected.cell - 1) % 7) + 1}列`,
        ),
      ),
      div(
        'lu-build',
        selected.items.length
          ? group(selected.items, 'items')
          : note('这格没有标注装备。'),
      ),
    ],
  )
}
function options({ s, names, update }, c, type) {
  const early = type === 'early',
    levels = new Map()
  for (const v of c[type]) {
    if (!levels.has(v.level)) levels.set(v.level, [])
    levels.get(v.level).push(v)
  }
  if (!levels.size) return note(`本榜暂无${early ? '过渡' : '变阵'}方案。`)
  return div(
    'lu-path',
    [...levels.keys()].map((level) => {
      const rows = levels.get(level),
        field = type + level,
        i = s[field] ?? 0,
        v = rows[i] ?? rows[0]
      const { into, out } = changes(c.units, v.units)
      return div(
        'lu-step',
        div(
          'lu-flex',
          bold(level + ' 人口'),
          rows.length > 1 &&
            select(
              level + '人口方案',
              Object.fromEntries(
                rows.map((x, j) => [j, `方案 ${j + 1} / ${rows.length}`]),
              ),
              String(i),
              (n) => update({ [field]: Number(n) }),
            ),
        ),
        sample(v) && note(sample(v)),
        !early && [
          div('lu-in', '换入　' + (names(into).join('、') || '无')),
          div('lu-out', '换出　' + (names(out).join('、') || '无')),
        ],
        div('lu-roster', names(v.units).join('、')),
      )
    }),
  )
}
function counters({ ctx, tables }, c) {
  const rows = c.counters.flatMap((x) => {
    const enemy = tables.comps.get(key({ source: c.source, id: x.id }))
    return enemy
      ? [
          btn(
            [
              bold(label(enemy)),
              Number.isFinite(x.delta) &&
                el('span', {}, (x.delta > 0 ? '+' : '') + num(x.delta, 3)),
              chinese(x.reason),
            ],
            () => ctx.go(route(enemy)),
            { class: 'lu-enemy' },
          ),
        ]
      : []
  })
  return rows.length
    ? div(
        '',
        note('与这些阵容同局时，正数表示本阵容均排变差，并非单挑胜率。'),
        rows,
      )
    : note('本榜未提供交手数据，无法判断克制关系。')
}
function trends(p, c) {
  const { days, windows } = periods(c.trends)
  const row = (x) =>
    div(
      'lu-trend',
      el('span', {}, x.day ?? `近 ${x.window} 小时`),
      count(x.count) + ' 场',
      bold('均排 ' + num(x.avg)),
    )
  return div(
    '',
    days.length > 0 && [
      title('每日趋势'),
      note('同一阵容的历史日均排名，可能跨版本。'),
      days.map(row),
    ],
    windows.length > 0 && [
      title('重叠时间窗'),
      note('各时段包含相同对局，场次不能相加，也不是逐日变化。'),
      windows.map(row),
    ],
    !days.length && !windows.length && note('本榜暂未提供趋势。'),
  )
}
