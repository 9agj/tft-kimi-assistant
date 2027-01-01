import { el, icon, num, pct } from '../shell/ui.js'
import { catalog, cost, list, stages } from './catalog.js'
import './library.css'

const box = (name, ...content) => el('div', { class: 'lib-' + name }, ...content)
const portrait = (row, size) =>
  !row.icon ? null : row.category === '光明' ? box('radiant', icon(row, size)) : icon(row, size)
const note = (text) => el('small', {}, text)
const strong = (text) => el('strong', {}, text)
const section = (title, ...content) => el('section', {}, el('h3', {}, title), ...content)
const unique = (values) => [...new Set(values.filter(Boolean))]

function controls({ data, state, route: { tab }, refresh }) {
  const filters = []
  function select(key, label, options) {
    if (!options.length) return
    function change(event) {
      state[key] = event.target.value
      refresh(true)
    }
    filters.push(
      el(
        'select',
        { 'aria-label': label, onchange: change },
        el('option', { value: '' }, '全部' + label),
        options.map((value) => el('option', { value, selected: state[key] === value }, value)),
      ),
    )
  }
  if (tab === 'champions') {
    select('cost', '费用', unique(data.champions.map(cost)))
    const assigned = new Set(data.champions.flatMap((h) => h.traits ?? []))
    select('trait', '羁绊', unique(data.traits.filter((t) => assigned.has(t.id)).map((t) => t.name)))
  }
  if (tab === 'items') select('category', '分类', unique(data.items.map((i) => i.category)))
  const available = unique(data.augments.flatMap(stages))
  if (tab === 'augments') {
    select('rarity', '稀有度', unique(data.augments.map((a) => a.rarity)))
    select('grade', '评级', unique(data.augments.map((a) => a.grade)))
    select('stage', '阶段', available)
  }
  return [
    filters.length ? box('filters', filters) : null,
    tab === 'augments' && !available.length ? note('本站未提供强化出现阶段') : null,
  ]
}

function caption(tab, row, index) {
  if (tab === 'champions')
    return [cost(row), ...index.memberOf(row).map((t) => t.name)].filter(Boolean).join(' · ')
  if (tab === 'items') return row.category || ''
  if (tab === 'traits') return row.thresholds?.length ? '激活档位  ' + row.thresholds.join(' / ') : ''
  return [row.rarity, row.grade, ...stages(row)].filter(Boolean).join(' · ')
}

function listing(ctx, index, open) {
  const {
    route: { tab },
    state,
  } = ctx
  if (!ctx.data[tab].length)
    return box('empty', tab === 'augments' ? '本站暂无强化图鉴资料。' : '本站暂无此类图鉴资料。')
  const rows = list(ctx, index)
  const clear = () => {
    for (const key of ['cost', 'category', 'trait', 'stage', 'rarity', 'grade']) delete state[key]
    state.q = ''
    ctx.refresh(true)
  }
  function entry(row) {
    const s = row.stats
    const duplicate = tab === 'augments' && index.variants.get(row.name).length > 1
    return el(
      'button',
      { class: 'lib-entry', onclick: () => open(tab, row) },
      box(
        'identity',
        portrait(row, 44),
        box('title', strong(row.name), note(caption(tab, row, index))),
        Number.isFinite(s?.avg) ? box('avg', strong(num(s.avg)), note('均排')) : null,
      ),
      duplicate ? box('difference', row.description) : null,
      s &&
        box(
          'rowstats',
          Number.isFinite(s.count) && el('span', {}, '样本 ' + s.count.toLocaleString('zh-CN')),
          Number.isFinite(s.top4) && el('span', {}, '前四 ' + pct(s.top4)),
          Number.isFinite(s.win) && el('span', {}, '登顶 ' + pct(s.win)),
        ),
    )
  }
  return [
    controls(ctx),
    box(
      'summary',
      el('span', { role: 'status' }, `${rows.length} 条 · ${state.q?.trim() ? '名称优先' : '本站原序'}`),
      el('button', { onclick: clear }, '清除筛选'),
    ),
    rows.length ? box('list', rows.map(entry)) : box('empty', '未找到匹配结果，请清除筛选或更换关键词。'),
  ]
}

function report(s) {
  if (!s) return null
  const values = [
    ['均排', num(s.avg)],
    ['前四率', pct(s.top4)],
    ['登顶率', pct(s.win)],
    ['样本', Number.isFinite(s.count) ? s.count.toLocaleString('zh-CN') : '—'],
  ]
  return box(
    'stats',
    values.map(([label, value]) => box('metric', note(label), strong(value))),
  )
}

function detail(ctx, index, open, row) {
  const { tab } = ctx.route
  function link(target, entity, label = entity?.name) {
    return entity
      ? el('button', { class: 'lib-link', onclick: () => open(target, entity) }, portrait(entity, 32), label)
      : note('本站未收录')
  }
  const gear = (id) => link('items', index.maps.items.get(id))
  const hero = (h) => link('champions', h, [h.name, cost(h)].filter(Boolean).join(' · '))
  const head = box(
    'identity',
    portrait(row, 54),
    box(
      'title',
      strong(tab === 'champions' ? cost(row) : caption(tab, row, index)),
      tab === 'augments' && !stages(row).length ? note('出现阶段未提供') : null,
    ),
  )
  if (
    !row.description &&
    !row.ability &&
    !row.builds?.length &&
    !row.components?.length &&
    !row.users?.length &&
    !row.trait &&
    !row.traits?.length &&
    !row.thresholds?.length &&
    !(tab === 'items' && index.results(row).length) &&
    !(tab === 'traits' && index.members(row).length)
  ) {
    return [head, report(row.stats), note('本站未提供更多详情')]
  }
  const effect = row.description ? section('效果', box('text', row.description)) : null
  if (tab === 'champions') {
    const traits = index.memberOf(row)
    const [name, ...rest] = (row.ability || '本站未提供技能说明').split('：')
    const builds = row.builds ?? []
    return [
      head,
      traits.length
        ? box(
            'links',
            traits.map((t) => link('traits', t)),
          )
        : null,
      section(rest.length ? '技能 · ' + name : '技能', box('text', rest.length ? rest.join('：') : name)),
      report(row.stats),
      section(
        '出装',
        builds.length
          ? builds.map((b) =>
              box(
                'build',
                box('links', b.items.map(gear)),
                Number.isFinite(b.count) && note(`样本 ${b.count.toLocaleString('zh-CN')}`),
                Number.isFinite(b.avg) && note('均排 ' + num(b.avg)),
              ),
            )
          : note('本站未提供出装'),
      ),
    ]
  }
  if (tab === 'items') {
    const products = index.results(row)
    const users = index.users(row)
    return [
      head,
      row.components?.length
        ? section(
            '合成配方',
            box(
              'links',
              row.components.map((id, i) => [i ? '＋' : null, gear(id)]),
            ),
          )
        : null,
      row.trait ? section('转职羁绊', link('traits', index.maps.traits.get(row.trait))) : null,
      effect,
      products.length
        ? section(
            '可合成 · 反查',
            note(`将${row.name}与左侧材料合成`),
            products.map(({ product, other }) =>
              box(
                'formula',
                box(
                  'links',
                  other.map((i) => link('items', i)),
                ),
                '→',
                link('items', product),
              ),
            ),
          )
        : null,
      report(row.stats),
      section('常用英雄', users.length ? box('links', users.map(hero)) : note('本站未提供常用英雄')),
    ]
  }
  if (tab === 'traits') {
    const members = index.members(row)
    const emblems = ctx.data.items.filter((i) => i.trait === row.id)
    return [
      head,
      effect,
      report(row.stats),
      section('羁绊成员', members.length ? box('links', members.map(hero)) : note('本站未提供固定成员')),
      emblems.length
        ? section(
            '转职装备',
            box(
              'links',
              emblems.map((i) => gear(i.id)),
            ),
          )
        : null,
    ]
  }
  const variants = index.variants.get(row.name).filter((a) => a.id !== row.id)
  return [
    head,
    effect,
    report(row.stats),
    variants.length
      ? section(
          '同名变体',
          variants.map((a) =>
            el(
              'button',
              { class: 'lib-entry', onclick: () => open(tab, a) },
              strong(caption(tab, a, index)),
              box('text', a.description),
            ),
          ),
        )
      : null,
  ]
}

export function render(ctx) {
  const { data, route, source } = ctx
  const index = catalog(data)
  const open = (tab, row) => ctx.go({ tab, id: row.id, source })
  const row = index.maps[route.tab].get(route.id)
  const translated = source === 'meta' && ['champions', 'traits'].includes(route.tab)
  const translatedItems = source === 'meta' && route.tab === 'items' && data.items.length > 0
  return box(
    'root',
    translated ? note('英雄和羁绊名称译自本站英文原文') : null,
    translatedItems ? note('装备名称译自本站统计键与纹章索引') : null,
    route.id
      ? row
        ? detail(ctx, index, open, row)
        : note('本站未收录，请返回重新查找')
      : listing(ctx, index, open),
  )
}
