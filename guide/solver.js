import {newRound,consume,tally,toggle,take,gear,recommend,synergies,operations,solveSlot} from './core.js'

const tabs = ['推荐','手记','攻略','站位','出装','过渡','变阵','强化','求解']
const sources = {meta:'排位聚类榜',op:'全球攻略榜'}
const index = rows => new Map(rows.map(r => [r.id,r]))
const cn = text => String(text ?? '').replace(/<[^>]*>/g,'').replace(/[a-zA-Z_]+/g,'').trim()
function node(tag, text='', cls='') {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = cn(text)
  return el
}
function button(text,fn,cls='') {
  const b = node('button',text,cls)
  b.type = 'button'
  b.onclick = fn
  return b
}
function row(...children) {
  const el = node('div','','kg-row')
  el.append(...children)
  return el
}
function choose(options,current,fn,label) {
  const select = node('select')
  select.setAttribute('aria-label',label)
  for (const [key,name] of options) select.add(new Option(cn(name),key))
  select.value = current
  select.onchange = () => fn(select.value)
  return select
}
function icon(entry) {
  if (!/^icons\/[a-f0-9]{64}\.png$/.test(entry?.icon)) return node('span')
  const el = node('img')
  el.alt = ''
  el.loading = 'lazy'
  el.onerror = () => el.remove()
  el.src = './'+entry.icon
  return el
}
function filterList(root,rows,render,placeholder) {
  const input = node('input'), list = node('div')
  input.type = 'search'
  input.placeholder = placeholder
  input.setAttribute('aria-label',placeholder)
  function refresh() {
    const found = rows.filter(x => x.name.includes(input.value.trim()))
    list.replaceChildren(...found.map(render))
    if (!found.length) list.append(node('p','暂无匹配记录'))
  }
  input.oninput = refresh
  refresh()
  root.append(input,list)
}
const stats = r => [Number.isFinite(r?.count) ? `${r.count} 场` : '', Number.isFinite(r?.avg) ? `均排 ${r.avg.toFixed(2)}` : ''].filter(Boolean).join(' · ')

export function mountSolver(root,snapshot,options={}) {
  const href = new URL('./guide.css',import.meta.url).href
  if (![...document.styleSheets].some(s => s.href === href)) {
    const link = node('link')
    link.rel = 'stylesheet'
    link.href = href
    document.head.append(link)
  }
  const units = index(snapshot.champions), items = index(snapshot.items), augments = index(snapshot.augments), traits = index(snapshot.traits)
  const names = (ids,table=units) => ids.map(id => cn(table.get(id)?.name) || '资料缺失').join('、') || '无'
  const stock = (bag,table=items) => Object.entries(bag).filter(([,n]) => n>0).sort((a,b)=>b[1]-a[1]).map(([id,n]) => `${names([id],table)}×${n}`).join('、') || '无'
  const shell = node('section','','km-guide'), nav = node('div','','kg-nav'), panel = node('div','','kg-panel')
  shell.append(nav,panel)
  root.replaceChildren(shell)
  let source = options.source === 'op' ? 'op' : 'meta'
  let current = options.comp || '', tab = current ? '攻略' : '推荐', ledger = '开局散件', edit, confirm = false, limit = 8, target = ''
  const storageKey = () => `guide:4:${snapshot.set}:${snapshot.patch}:${source}`
  function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey()))
      if (saved && Object.keys(newRound()).every(k => k in saved)) return saved
    } catch {}
    return newRound()
  }
  let game = restore()
  function change(fn) {
    fn()
    try { localStorage.setItem(storageKey(),JSON.stringify(game)) } catch {}
    draw(true)
  }
  function go(next,id=current) {
    current=id
    tab=next
    edit=null
    confirm=false
    draw(false)
  }
  const note = text => panel.append(node('p',text))
  const title = text => panel.append(node('h3',text))
  function counter(entry,key) {
    const bag = game[key], n = bag[entry.id] || 0
    const adjust = delta => change(() => { bag[entry.id] = Math.max(0,n+delta) })
    const minus = button('－',()=>adjust(-1)), plus = button('＋',()=>adjust(1))
    minus.disabled = n === 0
    minus.setAttribute('aria-label','减少'+cn(entry.name))
    plus.setAttribute('aria-label','增加'+cn(entry.name))
    const hint = key !== 'bought' || entry.special ? '' : n>=9 ? ' · 可合三星' : n>=3 ? ' · 可合二星' : n===2 ? ' · 对子' : ''
    const r = row(icon(entry),node('span',entry.name+hint,'kg-grow'),minus,node('b',n),plus)
    r.classList.add('kg-count')
    return r
  }
  function ledgerView() {
    const components = new Set(snapshot.items.flatMap(i => i.components))
    const groups = {'开局散件':['parts',snapshot.items.filter(i => components.has(i.id) || i.category === '散件')], '转职纹章':['emblems',snapshot.items.filter(i => i.trait)], '已购棋子':['bought',snapshot.champions.filter(u => !u.special).sort((a,b)=>a.cost-b.cost)]}
    panel.append(row(...Object.keys(groups).map(key=>button(key,()=>{ledger=key;go('手记')},key===ledger?'kg-on':''))))
    const [key,entries] = groups[ledger]
    note(`已记：${stock(game[key],key==='bought'?units:items)}`)
    const query = node('input')
    query.placeholder = '输入中文名称筛选'
    query.value = search
    query.oninput = () => {
      search=query.value
      for (const line of panel.querySelectorAll('.kg-count')) line.hidden=!line.textContent.includes(search)
    }
    panel.append(query)
    for (const entry of entries) panel.append(counter(key==='bought'?{...entry,name:`${entry.cost}费 · ${entry.name}`}:entry,key))
    query.oninput()
    if (!entries.length) note('当前图鉴没有相关条目')
    panel.append(button('查看推荐',()=>go('推荐')))
  }
  let search = ''
  function picks(pool) {
    const bar = row(...Object.entries(sources).map(([id,text])=>button(text,()=>{
      source=id;game=restore();go('推荐','')
    },source===id?'kg-on':'')))
    panel.append(bar)
    if (game.locked) panel.append(button('返回锁阵',()=>go('攻略',game.locked)))
    if (game.pinned) panel.append(button('置顶 · '+pool.find(c=>c.id===game.pinned)?.name,()=>go('攻略',game.pinned)))
    for (const r of recommend(snapshot,source,game)) {
      const pick = button(r.comp.name,()=>go('攻略',r.comp.id),'kg-pick')
      pick.append(node('small',`匹配 ${r.score} 分 · 已购 ${r.progress.matched}/${r.comp.units.length} · 散件 ${r.parts} · 纹章 ${r.emblems}`))
      panel.append(pick)
    }
    if (!pool.length) note('本榜暂无阵容，不使用其他榜单补齐。')
    note('按本榜取前三：已购每张两分，匹配首套散件每件一分，关联纹章每种三分。同分按榜单顺序。强化无明确关联不加分。')
    if (game.excluded.length) panel.append(button(`恢复全部同行排除（${game.excluded.length}）`,()=>change(()=>{game.excluded=[]})))
    panel.append(button(confirm?'确认重置':'重置本局',()=>{
      if (!confirm) {confirm=true;draw(true);return}
      change(()=>{game=newRound();confirm=false;current='';search=''})
    }))
    if (confirm) panel.append(button('取消',()=>{confirm=false;draw(true)}))
    title('本榜全部阵容')
    filterList(panel,pool,c=>button(c.name+(game.excluded.includes(c.id)?' · 已避开':''),()=>go('攻略',c.id),'kg-pick'),'搜索阵容')
  }
  function overview(c) {
    const {matched,missing}=consume(c.units,game.bought)
    const action = (name,key) => button(name,()=>change(()=>toggle(game,key,c.id)))
    panel.append(row(action(game.locked===c.id?'解锁':game.locked?'改锁此阵':'锁阵','locked'),action(game.pinned===c.id?'取消置顶':'置顶','pinned'),action(game.excluded.includes(c.id)?'恢复推荐':'避同行','excluded')))
    if (game.locked && game.locked!==c.id) panel.append(button('返回锁阵',()=>go('攻略',game.locked)))
    note(`${sources[source]} · ${c.grade || '未评级'} ${stats(c.stats)}`)
    title(`成型 ${matched}/${c.units.length}`)
    note('还缺：'+stock(tally(missing),units))
    note('开局散件：'+stock(game.parts)+'；纹章：'+stock(game.emblems))
    const copy = button(c.code?'复制阵容码':'复制棋子名单',async()=>{
      try {
        const text = c.code || names(c.units)
        if (window.Kimi?.copyText) window.Kimi.copyText(text)
        else await navigator.clipboard.writeText(text)
        copy.textContent='已复制'
      } catch {copy.replaceWith(node('p','复制受限，请长按名单：'+names(c.units)))}
    })
    panel.append(row(copy,button('记强化',()=>go('强化'))))
    if (options.onOpenComp) panel.append(button('阵容详情',()=>options.onOpenComp(source,c.id)))
    title('运营提示')
    const plan = operations(c,game.bought)
    for (const hint of plan.hints) note(hint)
    if (plan.early) note(`已购重合最多的过渡：${plan.early.level}人口 · ${names(plan.early.units)}`)
    if (plan.chase.length) note('追三星还需：'+plan.chase.map(id=>`${names([id])} ${9-(game.bought[id]||0)}张`).join('、'))
    if (missing.length) note(`补齐名单前，留意缺少的 ${missing.length} 个位置；同一棋子的多余副本不能替代其他棋子。`)
    else note('名单已齐，可对照站位和首套出装检查缺口。')
    for (const id of new Set(c.units)) if (units.has(id)) panel.append(counter(units.get(id),'bought'))
    traitsView(c.units)
  }
  function traitsView(roster) {
    title('羁绊与转职去向')
    note('同一棋子只计一次。纹章按可携带人数估算上限，未扣除其他装备占位。')
    for (const r of synergies(roster,units,snapshot.traits,items,game.emblems)) {
      if (!r.thresholds.length) {
        note(`${r.trait.name} · 不按棋子人数推算档位`)
        continue
      }
      note(`${r.trait.name} · 基础 ${r.base}，含纹章 ${r.total}`+(r.next?`，距 ${r.next} 档差 ${r.next-r.total}`:'')+(r.copies?`；可给：${names(r.targets)}`:''))
    }
  }
  function board(c) {
    const grid=node('div','','kg-grid'), placed=[]
    for (let cell=1;cell<=28;cell++) {
      const tile=node('div','','kg-cell')
      for (const p of (c.positions||[]).filter(p=>p.cell===cell)) {
        placed.push(p.unit)
        tile.append(icon(units.get(p.unit)),node('span',names([p.unit])))
      }
      grid.append(tile)
    }
    if (placed.length) panel.append(grid)
    else note('本榜未提供站位，不自动排布。')
    const rest=consume(c.units,tally(placed)).missing
    if (rest.length) note('未标位置：'+names(rest))
  }
  function gearView(c) {
    const plan=gear(c,items,game)
    if (!plan.slots.length) return note('本榜暂无这套阵容的出装。')
    const need=tally(plan.missing)
    title('首套散件缺口：'+stock(need))
    note('优先补数量最多的缺件。单件可合成不代表可同时合成。已有成装不再占用散件。')
    if (plan.slots.every(s=>s.pieces.every(p=>p.owned||p.recipe.length))) note('预留全队首套后的余件：'+stock(plan.left))
    else note('存在无配方装备，暂不建议重铸余件。')
    for (const slot of plan.slots) {
      title(names([slot.first.unit])+' · 首套 '+stats(slot.first))
      for (const p of slot.pieces) {
        panel.append(row(icon(items.get(p.id)),node('b',names([p.id],items),'kg-grow'),button(p.owned?'已拥有':'标记已有',()=>change(()=>{
          game.equipped=p.owned?game.equipped.filter(k=>k!==p.key):[...game.equipped,p.key]
        }),p.owned?'kg-on':'')))
        note(p.recipe.length?names(p.recipe,items)+(p.can?' · 单件可合成':''):'无合成配方')
        if (p.swaps.length) note('可单件平替：'+names(p.swaps,items))
      }
      for (const alt of slot.alternatives) note('备选：'+names(alt.items,items)+' '+stats(alt))
    }
    for (const id of new Set(plan.materials)) if (items.has(id)) panel.append(counter(items.get(id),'parts'))
  }
  function stages(c) {
    const rows = (tab==='过渡'?c.early:c.late)||[]
    if (!rows.length) note(`本榜暂无${tab}记录。`)
    for (const r of rows) {
      title(`${r.level}人口 · ${stats(r)}`)
      note(names(r.units))
      const [before,after] = tab==='过渡'?[r.units,c.units]:[c.units,r.units]
      note('换下：'+names(consume(before,tally(after)).missing)+'；换上：'+names(consume(after,tally(before)).missing))
    }
    if (tab==='变阵') for (const rival of c.counters||[]) {
      const other=snapshot.comps.find(x=>x.source===source&&x.id===rival.id)
      if (other) panel.append(button('对局参考 · '+other.name,()=>go('攻略',other.id)),node('p',rival.reason))
    }
  }
  function augmentView(pool) {
    if (edit) {
      const {key,i}=edit
      panel.append(button('返回强化',()=>go('强化')))
      filterList(panel,snapshot.augments,a=>{
        const b=button(`${a.name} · ${a.rarity} · ${a.grade||'未评级'}`,()=>change(()=>{game[key][i]=a.id;edit=null;panel.scrollTop=0}),'kg-option')
        b.prepend(icon(a))
        b.disabled=game.choices.includes(a.id)||game.selected.includes(a.id)
        return b
      },'查找强化名称')
      return
    }
    const lock=pool.find(c=>c.id===game.locked)
    note(lock?'锁阵：'+lock.name+'。说明提及羁绊仅作参考，不计入推荐。':'未锁阵，仅展示通用评级。')
    for (const key of ['choices','selected']) {
      title(key==='choices'?'强化三选一':'已选强化')
      game[key].forEach((id,i)=>{
        const a=augments.get(id)
        const label=(key==='choices'?'候选':'已选')+'一二三'[i]
        const r=row(button(a?`${label} · ${a.name}`:label,()=>{edit={key,i};draw(false)}))
        panel.append(r)
        if (!a) return
        if (key==='choices') {
          const select=button('选用',()=>change(()=>take(game,id)))
          select.disabled=!game.selected.includes('')
          r.append(select)
        }
        r.append(button('清除',()=>change(()=>{game[key][i]=''})))
        note(`${a.rarity} · ${a.grade||'未评级'} · ${a.description||'说明暂缺'}`)
        const mentions=lock?.traits.filter(t=>traits.has(t)&&a.description?.includes(`【${traits.get(t).name}】`))
        if (mentions?.length) note('说明提及：'+names(mentions,traits))
      })
    }
  }
  function solve() {
    title('羁绊求解 · 补位与单换')
    panel.append(row(choose(Array.from({length:10},(_,i)=>[i+1,`${i+1}人口`]),limit,v=>{limit=Number(v);draw(true)},'人口'),choose([['','不限羁绊'],...snapshot.traits.map(t=>[t.id,t.name])],target,v=>{target=v;draw(true)},'目标羁绊'),button('记牌',()=>{ledger='已购棋子';go('手记')})))
    const {roster,results}=solveSlot(snapshot,game,limit,target)
    note('按已购不同普通棋子估算场上名单：'+names(roster))
    note('未满补一人，满员换一人。优先目标升档，再按升档羁绊数减降档数、低费用排序；不估算胜率。')
    if (roster.length>limit) note('已购种类超过人口，请调高人口或减少记录。')
    else if (!results.length) note('暂无符合条件的单步方案。')
    for (const r of results.slice(0,8)) note(`${r.drop?'换下'+names([r.drop])+'，':''}上${r.add.name}（${r.add.cost}费） · 升档：${names(r.gains,traits)}；降档：${names(r.losses,traits)}`)
    traitsView(roster)
    title('散件合成求解')
    const recipes=snapshot.items.filter(it=>it.components.length&&!consume(it.components,game.parts).missing.length)
    if (!recipes.length) note('尚无可单独合成的装备。')
    for (const it of recipes) note(it.name+'：'+names(it.components,items))
    panel.append(button('记录散件',()=>{ledger='开局散件';go('手记')}))
  }
  function draw(keep) {
    const y=keep?panel.scrollTop:0
    if (!keep) search=''
    const pool=snapshot.comps.filter(c=>c.source===source)
    const comp=pool.find(c=>c.id===(current||game.locked||game.pinned)) || (!current?pool[0]:null)
    nav.replaceChildren(...tabs.map(name=>button(name,()=>go(name),name===tab?'kg-on':'')))
    if (options.overlay && window.Kimi?.closeOverlay) nav.append(button('关闭',()=>window.Kimi.closeOverlay()))
    panel.replaceChildren()
    if (tab==='推荐') picks(pool)
    else if (tab==='手记') ledgerView()
    else if (tab==='强化') augmentView(pool)
    else if (tab==='求解') solve()
    else if (!comp) panel.append(node('p','本榜未找到该阵容'),button('重新选阵',()=>go('推荐','')))
    else {
      title(comp.name)
      if (tab==='攻略') overview(comp)
      else if (tab==='站位') board(comp)
      else if (tab==='出装') gearView(comp)
      else stages(comp)
    }
    panel.scrollTop=y
    const active=nav.querySelector('.kg-on')
    nav.scrollLeft=Math.max(0,active.offsetLeft-nav.clientWidth/2+active.offsetWidth/2)
  }
  function sync(e) {
    if (e.key===storageKey()) {game=restore();draw(true)}
  }
  draw(false)
  window.addEventListener('storage',sync)
  return () => { window.removeEventListener('storage',sync);shell.remove() }
}
