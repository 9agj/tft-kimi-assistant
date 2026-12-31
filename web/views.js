import { key, grades, names, low, pages, filterRows } from './model.js'
export const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const fixed = (x) => (Number.isFinite(x) ? x.toFixed(2) : null)
const pct = (x) => (Number.isFinite(x) ? (100 * x).toFixed(1) + '%' : null)
const stage = (n) => ({ 2: '2-1', 3: '3-2', 4: '4-2' })[n]
const group = (title, body) =>
  body ? `<section class="panel"><h3>${title}</h3>${body}</section>` : ''
const icon = (r) =>
  /^icons\/[0-9a-f]{64}\.png$/.test(r.icon)
    ? `<img loading="lazy" src="./${r.icon}" alt="${esc(r.name)}" class="cost${Number(r.cost) || 0}">`
    : ''
const sample = (r) =>
  [
    r.count != null ? `${Number(r.count).toLocaleString('zh-CN')} 场` : '',
    fixed(r.avg) ? '均排 ' + fixed(r.avg) : '',
  ]
    .filter(Boolean)
    .join(' · ')
function stats(s) {
  if (!s) return ''
  return (
    '<div class="numbers">' +
    [
      ['均排', fixed(s.avg)],
      ['前四率', pct(s.top4)],
      ['登顶率', pct(s.win)],
      ['选取率', pct(s.pick)],
      ['场次', s.count?.toLocaleString('zh-CN')],
    ]
      .filter(([, v]) => v != null)
      .map(([k, v]) => `<span>${k}<b>${v}</b></span>`)
      .join('') +
    '</div>'
  )
}
export function createViews(data, idx, favorites) {
  const row = (t, k) => idx[t][k]
  const related = (t, r) => [
    ...(r.units || []).map((k) => row('champions', k).name),
    ...(r.traits || []).map((k) => row('traits', k).name),
  ]
  const link = (t, r) =>
    `<button class="token" data-open="${t}/${key(r)}">${icon(r)}${esc(r.name)}</button>`
  const tokens = (t, ids = []) =>
    `<div class="wrap">${ids.map((id) => link(t, row(t, id))).join('')}</div>`
  const units = (ids) => tokens('champions', ids)
  const gear = (ids) => tokens('items', ids)
  const favorite = (r) =>
    `<button data-fav="${key(r)}" aria-pressed="${favorites.has(key(r))}">${favorites.has(key(r)) ? '取消收藏' : '收藏'}</button>`
  const actions = (r) =>
    `<div class="actions">${favorite(r)}<button data-copy="${key(r)}">${r.code ? '复制阵容码' : '复制名单'}</button><button data-overlay="${key(r)}">悬浮查看</button></div>`
  function filters(t, f) {
    function select(k, label, values) {
      const entries = Array.isArray(values)
        ? [['', '全部' + label], ...values.map((v) => [v, v])]
        : Object.entries(values)
      return `<select aria-label="${label}" data-filter="${k}">${entries
        .sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : 0))
        .map(
          ([v, n]) =>
            `<option value="${esc(v)}" ${String(v) === (f[k] || '') ? 'selected' : ''}>${esc(n)}</option>`,
        )
        .join('')}</select>`
    }
    const toggle = (k, label) =>
      `<button aria-pressed="${!!f[k]}" data-toggle="${k}">${label}</button>`
    const unique = (k) => [...new Set(data[t].map((r) => r[k]))]
    const order = (arr) =>
      select(
        'sort',
        '排序',
        Object.fromEntries(['综合', ...arr].map((v) => [v, v])),
      )
    const sources = Object.fromEntries(
      Object.entries(names).filter(([s]) =>
        data.comps.some((c) => c.source === s),
      ),
    )
    let controls = ''
    if (t === 'comps')
      controls =
        select('source', '阵容来源', sources) +
        select('grade', '评级', grades) +
        order(['均排', '选取率', '来源原序']) +
        toggle('favorites', '仅看收藏')
    if (t === 'items') controls = select('category', '分类', unique('category'))
    if (t === 'champions')
      controls =
        select('cost', '费用', {
          '': '全部费用',
          ...Object.fromEntries(
            unique('cost')
              .sort((a, b) => a - b)
              .map((n) => [n, n + '费']),
          ),
        }) + toggle('special', '包含特殊单位')
    if (['items', 'champions'].includes(t))
      controls += order(['登场', '影响']) + select('board', '统计来源', names)
    if (t === 'augments')
      controls =
        select('rarity', '稀有度', ['白银', '黄金', '棱彩']) +
        select('grade', '评级', grades) +
        select('stage', '阶段', {
          '': '全部阶段',
          2: '2-1',
          3: '3-2',
          4: '4-2',
        })
    const hint =
      t === 'comps'
        ? '阵容、英雄、羁绊'
        : t === 'champions'
          ? '英雄、羁绊'
          : pages[t]
    return `<div class="search"><input type="search" aria-label="搜索${pages[t]}" placeholder="搜索${hint}或拼音" value="${esc(f.q || '')}" autocomplete="off"><button data-reset>重置</button></div><div class="wrap">${controls}</div>`
  }
  function caption(t, r) {
    if (t === 'items') return esc(r.category)
    if (t === 'champions')
      return [r.special ? '特殊单位' : r.cost + '费', ...related(t, r)]
        .map(esc)
        .join(' · ')
    if (t === 'augments')
      return [
        r.rarity,
        r.grade,
        r.stages.length ? r.stages.map(stage).join('、') : '阶段未披露',
      ]
        .map(esc)
        .join(' · ')
    return '激活档位 ' + r.thresholds.join(' / ')
  }
  function listing(t, f) {
    const list = filterRows(data[t], f, (r) => related(t, r), favorites)
    const card = (r) =>
      t === 'comps'
        ? `<article class="card"><button class="entry" data-open="comps/${key(r)}"><span class="line"><em>${r.grade}</em><strong>${esc(r.name)}</strong><i>›</i></span><span class="portraits">${r.units.map((id) => icon(idx.champions[id])).join('')}</span>${stats(r.stats)}</button>${actions(r)}</article>`
        : `<article class="card ${r.category === '光明' ? 'radiant' : ''}"><button class="entry" data-open="${t}/${key(r)}"><span class="line">${icon(r)}<span><strong>${esc(r.name)}</strong><small>${caption(t, r)}</small></span><i>›</i></span>${stats(f.board === 'op' ? r.opStats : r.stats)}</button></article>`
    const fold = t === 'comps' && !f.q && !f.favorites ? list.filter(low) : []
    const visible = fold.length ? list.filter((r) => !low(r)) : list
    const groups = grades
      .map((g) => {
        const rows = fold.filter((r) => r.grade === g)
        return rows.length
          ? `<details data-grade="${g}"><summary>${g} · 低登场阵容 ${rows.length} 套（低于百分之一）</summary><div class="grid">${rows.map(card).join('')}</div></details>`
          : ''
      })
      .join('')
    return (
      `<p class="count" role="status">${t === 'comps' ? names[f.source] : pages[t] + '图鉴'} · ${list.length} ${t === 'comps' ? '套' : '条'}${f.sort === '影响' ? ' · 按平均排名从低到高' : ''}</p>` +
      (list.length
        ? `<div class="grid">${visible.map(card).join('')}</div>${groups}`
        : `<section class="panel"><h3>${f.favorites ? '当前榜单没有匹配的收藏' : '没有符合条件的结果'}</h3><button data-reset>清除筛选</button></section>`)
    )
  }
  function builds(rows) {
    return rows
      .map(
        (b) =>
          `<div class="build">${b.unit ? link('champions', idx.champions[b.unit]) : ''}${gear(b.items)}<small>${sample(b)}</small></div>`,
      )
      .join('')
  }
  function catalog(t, r) {
    let body = `<div class="line">${icon(r)}<b>${caption(t, r)}</b></div>`
    if (r.description) body += group('效果', `<p>${esc(r.description)}</p>`)
    if (t === 'champions')
      body +=
        group('技能', `<p>${esc(r.ability)}</p>`) +
        group('羁绊', tokens('traits', r.traits)) +
        group('推荐出装', builds(r.builds || []))
    if (t === 'items') {
      const results = data.items.filter((i) => i.components.includes(r.id))
      if (r.components.length) body += group('合成配方', gear(r.components))
      if (results.length)
        body += group('可合成 · 反查', gear(results.map((i) => i.id)))
      if (r.trait) body += group('转职羁绊', tokens('traits', [r.trait]))
    }
    if (t === 'traits')
      body += group(
        '相关英雄',
        units(
          data.champions
            .filter((c) => c.traits.includes(r.id))
            .map((c) => c.id),
        ),
      )
    return (
      body +
      group(names.meta, stats(r.stats)) +
      group(names.op, stats(r.opStats))
    )
  }
  function comp(r, tab) {
    const roster = () =>
      group('成型阵容', units(r.units)) +
      group('羁绊', tokens('traits', r.traits))
    const stars = () => (r.stars.length ? group('追三星', units(r.stars)) : '')
    const options = (rows) =>
      rows
        .map((v) => group(`${v.level} 人口 · ${sample(v)}`, units(v.units)))
        .join('')
    const board = () =>
      '<div class="board" aria-label="四排七列站位">' +
      Array.from({ length: 28 }, (_, i) => {
        const p = r.positions.find((p) => p.cell === i + 1)
        return `<span>${p ? `<button data-open="champions/${p.unit}" aria-label="第${Math.floor(i / 7) + 1}排第${(i % 7) + 1}列${esc(idx.champions[p.unit].name)}">${icon(idx.champions[p.unit])}</button>` : ''}</span>`
      }).join('') +
      '</div>'
    const tabs = {
      概览: () => stats(r.stats) + roster() + stars(),
      站位: () => (r.positions.length ? board() + units(r.units) : ''),
      攻略: () =>
        [
          r.tips ? group('运营要点', `<p>${esc(r.tips)}</p>`) : '',
          stars(),
          builds(r.builds.slice(0, 1)),
        ].join(''),
      英雄: () =>
        r.units
          .map((id) => {
            const u = idx.champions[id]
            return group(
              `${u.special ? '特殊单位' : u.cost + '费'} · ${esc(u.name)}`,
              link('champions', u) +
                tokens('traits', u.traits) +
                builds(r.builds.filter((b) => b.unit === id)),
            )
          })
          .join(''),
      装备: () => builds(r.builds),
      过渡: () => options(r.early),
      变阵: () => options(r.late),
      克制: () =>
        r.counters
          .map((v) => {
            const other = idx.comps[r.source + ':' + v.id]
            return other
              ? group(
                  esc(other.name),
                  link('comps', other) +
                    `<p>${Number.isFinite(v.delta) ? '差值 ' + fixed(v.delta) + ' ' : ''}${esc(v.reason || '')}</p>`,
                )
              : ''
          })
          .join(''),
      趋势: () =>
        r.trends
          .map(
            (v) =>
              `<div class="trend"><b>${v.window ? Number(v.window) + ' 小时' : esc(v.day)}</b> ${sample(v)}<meter min="1" max="8" value="${Number(v.avg)}" aria-label="平均排名"></meter></div>`,
          )
          .join(''),
    }
    const content =
      tabs[tab]() || `<p>本榜未提供${tab}数据，可核对成型阵容。</p>` + roster()
    return `<small>${names[r.source]} · ${r.grade}</small>${actions(r)}<div class="tabs">${Object.keys(
      tabs,
    )
      .map(
        (n) =>
          `<button data-tab="${n}" aria-pressed="${n === tab}">${n}</button>`,
      )
      .join(
        '',
      )}</div>${content}<button class="primary" data-solve="${key(r)}">带入求解器</button>`
  }
  return { filters, listing, catalog, comp }
}
