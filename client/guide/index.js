import {openSolver} from '../solver.js'
import {el,icon,num,pct} from '../shell/ui.js'
import {indexById,boardRows,slotId,visibleRows,readGame,mark,choose} from './engine.js'
import './guide.css'

const box = (cls,...children) => el('div',{class:`gd-${cls}`},...children)
const row = (...children) => box('row',...children)
const btn = (label,onclick,on=false) => el('button',{type:'button',onclick,'aria-pressed':on},label)
const note = text => el('p',{},text)
const heading = text => el('h3',{},text)
const hot = text => el('strong',{},text)
const primary = ['站位','装备','过渡','变阵','更多']
const sourceName = source => source === 'op' ? '全球攻略榜' : '排位聚类榜'
const stat = s => [s.count && `${s.count.toLocaleString('zh-CN')}局`,Number.isFinite(s.avg) && `均排 ${num(s.avg)}`,Number.isFinite(s.top4) && `前四 ${pct(s.top4)}`].filter(Boolean).join('  ')

let previousSync
export function render(ctx) {
  const {data,route,state,overlayMode} = ctx
  const units = indexById(data.champions), items = indexById(data.items)
  const traits = indexById(data.traits), augs = indexById(data.augments)
  const names = (ids,table=units) => ids.map(id => table.get(id)?.name ?? '未知').join('、') || '无'
  const list = (bag,table=items) => Object.entries(bag).filter(([,n]) => n).map(([id,n]) => `${names([id],table)}×${n}`).join('、') || '无'
  const root = box(overlayMode ? 'float' : 'page')
  const panel = box('panel'), nav = el('nav',{'aria-label':'攻略切换'})
  root.append(panel,nav)
  let game,pool,current,key,warning='',filter='',editing=null,selectedCell=0,ledger='bag'
  let tab = state.section || (route.id ? '站位' : '选阵')
  const source = ctx.source
  function read() {
    let saved
    try { saved = JSON.parse(localStorage.getItem(key)) } catch { warning = '未能读取手记，可在本页临时记录。' }
    return readGame(saved,data,pool)
  }
  function load(id) {
    pool = data.comps.filter(c => c.source === source)
    key = `kimi:round:site:${data.set}:${data.patch}:${source}`
    game = read()
    current = pool.find(c => c.id === (id || game.lock)) || (!id && pool[0])
  }
  load(state.viewing || route.id)
  function save() {
    try { localStorage.setItem(key,JSON.stringify(game)); warning='' } catch { warning='无法保存，当前手记仅本页有效。' }
  }
  function change(fn) {
    fn(); save(); draw(true)
  }
  function go(section,c=current) {
    current = c; tab = section; filter = ''; editing = null; selectedCell = 0
    state.viewing = c?.id; state.section = section
    draw(false)
  }
  const link = (text,section=text,c=current) => btn(text,() => go(section,c))
  const find = id => pool.find(c => c.id === id)
  const shortcut = (id,text) => id && find(id) ? link(`${text} · ${find(id).name}`,'攻略',find(id)) : null
  function controls(c) {
    return row(...[['lock','锁阵','解锁'],['pin','置顶','取消置顶'],['avoid','避同行','恢复显示']].map(([k,off,on]) => {
      const active = k === 'avoid' ? game.avoid.includes(c.id) : game[k] === c.id
      return btn(active ? on : off,() => change(() => mark(game,k,c.id)),active)
    }))
  }
  function more() {
    panel.append(box('menu',...['攻略','选阵','手记','强化'].map(t => link(t)),btn('求解器',() => openSolver()),link('重置')))
    panel.append(note(sourceName(source)))
    if (current) panel.append(heading(current.name),controls(current))
    panel.append(row(shortcut(game.lock,'返回锁阵'),shortcut(game.pin,'置顶')))
  }
  function board(c) {
    const positions = boardRows(c)
    const selected = positions.get(selectedCell)
    const title = selected ? names([selected.unit]) : c.name
    const label = btn([el('b',{},title),hot(selected ? '返回' : '攻略 ›')],() => {
      if (selected) {selectedCell=0; draw()} else go('攻略')
    })
    label.className='gd-caption'
    panel.append(label)
    if (!positions.size) {
      panel.append(note(`${sourceName(source)} 暂无可核实的整盘站位。`))
      if (c.distributions?.length) {
        panel.append(heading('原始格号与频次 · 不代表实际站位'))
        for (const d of c.distributions) panel.append(row(icon(units.get(d.unit),28),hot(names([d.unit]))),note(d.cells.map(p => `${p.rawCell}号 ${p.count}次`).join('、')))
      } else panel.append(note(names(c.units)))
      panel.append(row(link('选阵'),link('手记')))
      return
    }
    const grid = box('board')
    for (let cell=1;cell<=28;cell++) {
      const p = positions.get(cell)
      const u = units.get(p?.unit)
      const tile = u ? btn([icon(u,40),el('span',{},u.name)],() => {selectedCell = selectedCell === cell ? 0 : cell; draw()},selectedCell === cell) : box('empty')
      tile.dataset.cell=String(cell)
      if (u) {
        tile.setAttribute('aria-label',`${u.name}，第${cell}格`)
        tile.style.setProperty('--cost',['','#9eafc3','#64d6ad','#60b9ff','#c594fa','#ffc766','#f98471'][u.cost] || '#ffc766')
        if (p.items?.length) tile.append(box('icons',p.items.map(id => icon(items.get(id),14))))
      }
      grid.append(tile)
    }
    panel.append(grid)
  }
  function picks() {
    panel.append(row(link('手记'),link('强化'),link('重置')),row(shortcut(game.lock,'锁阵'),shortcut(game.pin,'置顶')),heading(sourceName(source)+' · 原站顺序'))
    if (!pool.length) panel.append(note('该站暂无阵容。'))
    picker(visibleRows(pool,game),c => link(c.name,'攻略',c),'找阵容')
    for (const c of pool.filter(c => game.avoid.includes(c.id))) {
      panel.append(row(c.name,btn('恢复显示',() => change(() => mark(game,'avoid',c.id)))))
    }
  }
  function picker(rows,view,placeholder) {
    const results = box('results')
    function update(q) {
      const shown = rows.filter(u => !q || (ctx.match ? ctx.match(u.name,q) : u.name.includes(q)))
      results.replaceChildren(...shown.map(view))
      if (!shown.length) results.append(note('未找到，换个名称试试。'))
    }
    if (!overlayMode) panel.append(el('input',{placeholder,'aria-label':placeholder,value:filter,oninput:e => {filter=e.target.value.trim();update(filter)}}))
    update(filter); panel.append(results)
  }
  function overview(c) {
    panel.append(heading(c.name),controls(c),note([sourceName(source),c.grade,stat(c.stats || {})].filter(Boolean).join('　')),note(names(c.units)),note('散件：'+list(game.bag)+'；纹章：'+list(game.badges)))
    const copy = btn(c.code ? '复制阵容码' : '复制名单',async () => {
      try {
        const text = c.code || names(c.units)
        if (ctx.copy) await ctx.copy(text)
        else if (window.Kimi?.copyText) window.Kimi.copyText(text)
        else await navigator.clipboard.writeText(text)
        copy.textContent='已复制'
      } catch {copy.textContent='复制失败'}
    })
    panel.append(row(copy,link('手记'),link('强化'),!overlayMode && btn('阵容详情',() => ctx.go({tab:'comps',source,id:c.id}))))
    if (game.lock && game.lock !== c.id) panel.append(shortcut(game.lock,'返回锁阵'))
    if (c.tips) panel.append(note(c.tips))
    if (c.traits?.length) panel.append(heading('阵容羁绊'),note(names(c.traits,traits)))
  }
  function gear(c) {
    panel.append(row(btn('求解器',() => openSolver()),link('手记')))
    const rows = [...boardRows(c).values()].filter(p => p.items?.length)
    if (!rows.length) panel.append(note(`${sourceName(source)} 暂无可核实的逐格装备。`))
    if (c.builds?.length) {
      panel.append(heading('原站出装 · 不对应棋格'))
      for (const build of c.builds) {
        const unit = units.get(build.unit)
        panel.append(row(icon(unit,28),hot(unit.name),stat(build)),row(build.items.map(id => icon(items.get(id),28))),note(names(build.items,items)))
      }
    }
    for (const p of rows) {
      const u = units.get(p.unit)
      panel.append(row(icon(u,30),heading(`${u.name} · 第${p.cell}格`)))
      p.items.forEach((id,i) => {
        const it = items.get(id)
        const key = slotId(source,c.id,p,i)
        const worn = game.worn.includes(key)
        const toggle = btn([icon(it,28),el('b',{},it.name),hot(worn ? '已装备' : '标为已有')],() => change(() => mark(game,'worn',key)),worn)
        toggle.className='gd-slot'
        panel.append(toggle)
      })
    }
  }
  function stages(c) {
    const rows = (tab === '过渡' ? c.early : c.late) || []
    panel.append(heading(c.name))
    if (!rows.length) panel.append(note(`${sourceName(source)} 暂无可核实的${tab}。`))
    for (const r of rows) {
      panel.append(row(r.level && hot(`${r.level}人口`),stat(r)),box('strip',r.units.map(id => box('unit',icon(units.get(id),30),names([id])))))
    }
  }
  const books = {bag:'开局散件',badges:'纹章',roster:'已购棋子'}
  function record() {
    panel.append(row(...Object.entries(books).map(([k,title]) => btn(title,() => {ledger=k;go('手记')},k===ledger))))
    const champs = ledger === 'roster', bag = game[ledger]
    const rows = champs ? data.champions.filter(u => !u.special) : data.items.filter(i => i.category === (ledger === 'bag' ? '散件' : '转职'))
    panel.append(row(link('选阵'),note('已记：'+list(bag,champs ? units : items))))
    const adjust = (id,n) => change(() => {bag[id]=Math.max(0,Math.min(99,(bag[id] || 0)+n))})
    picker(rows,u => {
      const entry = box('counter',icon(u,28),el('span',{},champs ? `${u.cost}费 ${u.name}` : u.name))
      for (const delta of [-1,1]) {
        const button = btn(delta>0 ? '＋' : '－',() => adjust(u.id,delta))
        button.setAttribute('aria-label',(delta>0 ? '增加' : '减少')+u.name)
        button.disabled = delta>0 ? bag[u.id]===99 : !bag[u.id]
        if (delta>0) entry.append(hot(bag[u.id] || '0'))
        entry.append(button)
      }
      return entry
    },'按名称查找')
  }
  function augments() {
    if (!augs.size) return panel.append(note(`${sourceName(source)} 暂未提供强化资料。`),link('返回手记','手记'))
    if (editing) {
      const {key,i} = editing
      const used = [...game.taken,...game.offered]
      panel.append(link('返回强化','强化'))
      const rows = data.augments.filter(a => !used.includes(a.id))
      picker(rows,a => btn([icon(a,24),a.name],() => {game[key][i]=a.id;save();go('强化')}),'找强化')
      return
    }
    const locked = find(game.lock)
    if (locked) panel.append(note('锁阵：'+locked.name))
    for (const key of ['offered','taken']) {
      const offered = key === 'offered'
      panel.append(heading(offered ? '强化三选一' : '已选强化'))
      game[key].forEach((id,i) => {
        const a = augs.get(id)
        const edit = btn(a ? [icon(a,24),a.name] : `＋ ${offered ? '候选' : '已选'} ${i+1}`,() => {editing={key,i};draw()})
        const line = row(edit)
        panel.append(line)
        if (!a) return
        if (offered && game.taken.includes('')) line.append(btn('选用',() => change(() => choose(game,id))))
        line.append(btn('清除',() => change(() => {game[key][i]=''})))
        panel.append(note([a.rarity,a.grade,a.description].filter(Boolean).join('　')))
      })
    }
  }
  function draw(keep=false) {
    const y = keep ? panel.scrollTop : 0
    nav.replaceChildren(...primary.map(t => btn(t,() => go(t),tab===t || t==='更多' && !primary.includes(tab))))
    panel.replaceChildren()
    panel.classList.toggle('gd-map',tab==='站位' && !!current)
    if (warning && tab!=='站位') panel.append(note(warning))
    const pages = {更多:more,选阵:picks,手记:record,强化:augments,重置:() => panel.append(heading('重置本局？'),note('将清除本榜手记、强化、装备和锁阵等记录。'),row(btn('确认重置',() => {game=readGame(null,data,pool);save();go('选阵',pool[0])}),link('取消','更多')))}
    if (Object.hasOwn(pages,tab)) pages[tab]()
    else if (!current) panel.append(note('本榜未找到该阵容。'),link('重新选阵','选阵'))
    else if (['站位','装备','攻略','过渡','变阵'].includes(tab)) ({站位:board,装备:gear,攻略:overview,过渡:stages,变阵:stages})[tab](current)
    else picks()
    panel.scrollTop = y
    if (!keep && root.isConnected && !overlayMode) window.scrollTo(0,0)
  }
  const sync = e => {
    if (!root.isConnected) window.removeEventListener('storage',sync)
    else if (e.key === key) {game=read();draw(true)}
  }
  if (previousSync) window.removeEventListener('storage',previousSync)
  previousSync = sync
  window.addEventListener('storage',sync)
  draw()
  return root
}
