// node qa/browser.mjs 静态根 证据目录。QA_SIZES 仅用于单尺寸开发排障。
import {chromium} from 'playwright-core'
import binary from '@sparticuz/chromium'
import {readFileSync,existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {chinese,digest,verify,siteData} from './check.mjs'
import {board} from './board.mjs'
const [root,out]=process.argv.slice(2).map(x=>resolve(x))
assert(root&&out&&root!==out,'需要静态根和独立证据目录')
mkdirSync(out,{recursive:true})
const review=existsSync(join(root,'REVIEW_ONLY'))
const bytes=readFileSync(join(root,'snapshot.json')),data=JSON.parse(bytes)
if(!review) await verify(root)
const report={review,filtered:!!process.env.QA_SIZES,snapshot:digest(bytes),pages:[],errors:[]}
const views=[[320,568],[390,844],[768,1024],[844,390],[1280,720],[250,166,true],[350,208,true],[416,252,true],[352,426,true]]
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||await binary.executablePath(),args:binary.args.filter(a=>!a.includes('single-process')),headless:true})
const exact=(el,name)=>el.getByRole('button',{name,exact:true}).first()
const compact=s=>s.replace(/\s/g,'')
async function run([width,height,mini=false]) {
  const name=`${width}x${height}`, stats={name,taps:0,scans:0,shots:[],small:[],errors:[]}
  report.pages.push(stats)
  const ctx=await browser.newContext({viewport:{width,height},isMobile:true,hasTouch:true,locale:'zh-CN',serviceWorkers:'block'})
  const p=await ctx.newPage();p.setDefaultTimeout(4500)
  let fault=true
  const origin='https://qa.invalid/'
  await p.route('**/*',route=>{
    const url=route.request().url(),file=new URL(url).pathname.slice(1)
    if(!url.startsWith(origin)||!/^((index|overlay)\.(html|js|css)|snapshot\.json|icons\/[a-f0-9]{64}\.png)$/.test(file)) {
      stats.errors.push('意外请求 '+file);return route.abort()
    }
    if(fault && file==='snapshot.json')return route.fulfill({status:503,body:'离线'})
    return route.fulfill({path:join(root,file)})
  })
  p.on('pageerror',err=>stats.errors.push(String(err)))
  await p.addInitScript(()=>{
    window.calls=[]
    window.open=(...args)=>{window.calls.push(['web',...args]);return null}
    if(sessionStorage.getItem('qa-browser')) return
    window.Kimi=new Proxy({}, {get:(_,k)=>(...args)=>{
      window.calls.push([k,...args]);return k==='getVersion'?'4.0.0':false
    }})
  })
  const main=p.locator('main'),panel=p.locator('.gd-panel'),dock=p.locator('.km-dock'),nav=p.locator('nav[aria-label="攻略切换"]')
  const scan=async()=>{
    const state=await p.evaluate(()=>{
      const text=[document.title,document.body.innerText],tiny=[],bad=[]
      for(const e of document.querySelectorAll('[aria-label],[placeholder],[alt],[title],button,select,input,img')) {
        for(const k of ['aria-label','placeholder','title','alt']) if(e.getAttribute(k))text.push(e.getAttribute(k))
        const r=e.getBoundingClientRect()
        if(!r.width||!r.height||r.bottom<0||r.top>innerHeight)continue
        if(e.matches('button,input,select') && Math.min(r.width,r.height)<43.9)tiny.push([e.getAttribute('aria-label')||e.innerText.slice(0,14),Math.round(r.width),Math.round(r.height)])
        if(e.matches('img') && (e.complete&&!e.naturalWidth || !/^https:\/\/qa.invalid\/icons\/[a-f0-9]{64}\.png$/.test(e.src)))bad.push(e.alt)
      }
      return {text:text.join('\n'),tiny,bad,overflow:document.documentElement.scrollWidth-innerWidth}
    })
    stats.scans++
    assert(state.overflow<=1,'横向溢出 '+state.overflow);assert.deepEqual(state.bad,[],'图片错误')
    for(const t of state.tiny)if(stats.small.length<30&&!stats.small.some(q=>q[0]===t[0]))stats.small.push(t)
    assert(!/无法显示此页|undefined|NaN|null|\[object Object\]/i.test(state.text),'页面异常')
    chinese(name,state.text)
    assert.deepEqual(stats.errors,[])
    return state.text
  }
  const shot=async label=>{
    await p.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.images].filter(i=>i.loading!=='lazy'||i.complete).map(i=>i.decode().catch(()=>{})))})
    const file=`${name}-${label}.png`
    await p.screenshot({path:join(out,file),animations:'disabled'});stats.shots.push(file);await scan()
  }
  const tap=async target=>{await target.first().tap();stats.taps++;await scan()}
  const click=(el,title)=>tap(exact(el,title))
  const more=async title=>{await click(nav,'更多');await click(panel,title)}
  const back=()=>click(p,'返回')
  const solver=async (scope,label,web=false)=>{
    const state=()=>p.evaluate(()=>JSON.stringify(localStorage))
    const before=await state(), start=await p.evaluate(()=>window.calls.length)
    await click(scope,label)
    const calls=await p.evaluate(i=>window.calls.slice(i).filter(a=>['openSolver','web'].includes(a[0])),start)
    assert.equal(calls.length,1,'仅允许单次求解器跳转')
    if(web) {
      const [,url,target,features,...extra]=calls[0]
      assert.equal(url,'https://tftloop.com/');assert.equal(target,'_blank')
      assert(features?.includes('noopener')&&features?.includes('noreferrer')&&!extra.length,'外链不应传递来源或本局数据')
    } else assert.deepEqual(calls[0],['openSolver'])
    assert.equal(await state(),before,'打开求解器丢失对局记录')
    stats.solver=(stats.solver||0)+1
  }
  const source=width===350||width===352||!mini?'op':'meta', current=siteData(data,source)
  const row=current.comps.find(c=>c.positions.length)??current.comps[0]
  const path=mini?`overlay.html?comp=${row.id}&source=${source}`:'index.html'
  try {
    await p.goto(origin+path,{waitUntil:'networkidle'})
    await shot('读取故障');fault=false
    await click(p,mini?'重试':'重新读取')
    await p.locator(mini?'.gd-panel':'.lu-open').first().waitFor()
    await shot('首屏')
    if(!mini) {
      const pick=src=>p.locator(`.km-sites button[data-source=${src}]`),query=p.locator('input[type=search]')
      for(const src of ['meta','op']) {
        const site=siteData(data,src)
        if(await pick(src).getAttribute('aria-pressed')!=='true')await tap(pick(src))
        const list=p.locator('.lu-open')
        assert.equal(await list.count(),site.comps.length)
        const names=await list.allInnerTexts()
        site.comps.forEach((c,i)=>assert(compact(names[i]).includes(compact(c.name)),`榜单顺序 ${i} ${c.name}`))
        const record=site.comps[0],label=record.name
        await tap(list);await shot(src+'详情');await board(p,site,record)
        assert((await main.innerText()).includes(record.stats.avg.toFixed(2)),label)
        await tap(main.locator('button[aria-label^="收藏"]'))
        await main.locator('button[aria-label^="取消收藏"]').waitFor()
        for(const t of ['过渡','变阵','克制','趋势','站位']) {
          await click(main,t);await shot(src+t)
          if(t==='趋势'&&src==='op') {
            const text=await main.innerText();assert(!/\d{4}-\d\d-\d\d/.test(text))
            for(const trend of record.trends) assert(compact(text).includes(trend.window+'小时'))
          }
        }
        await solver(main,'打开求解器')
        await tap(main.getByRole('button',{name:/^复制/}));await click(main,'悬浮查看')
        const calls=await p.evaluate(()=>window.calls)
        assert.deepEqual(calls.findLast(a=>a[0]==='openOverlay'),['openOverlay',record.id,record.name,src])
        const copied=calls.findLast(a=>a[0]==='copyText')?.[1]
        assert(record.code?copied===record.code:record.units.every(id=>copied.includes(site.champions.find(u=>u.id===id).name)))
        await tap(main.locator('.lu-link:visible'));await p.locator('.lib-root').waitFor();await back();await back()
        assert.equal(await pick(src).getAttribute('aria-pressed'),'true');await click(main,'仅看收藏');assert.equal(await p.locator('.lu-open').count(),1);await click(main,'仅看收藏')
      }
      await click(main,'比较');await click(main,'对照');await shot('对照');await click(main,'返回列表')
      for(const [tab,table] of [['英雄','champions'],['装备','items'],['羁绊','traits'],['强化','augments']]) {
        await click(dock,tab);await shot(tab+'列表')
        const entries=p.locator('.lib-entry'),sample=current[table].find(r=>!r.special&&current[table].filter(a=>a.name===r.name).length===1)
        await query.fill('确定没有这一项');await entries.first().waitFor({state:'detached'});await scan()
        await query.fill(sample.name);await tap(entries.filter({hasText:sample.name}));await shot(tab+'详情')
        assert(compact(await main.innerText()).includes(compact(sample.ability?.replace(/^[^：]{1,20}：/,'')??sample.description).slice(0,20)),tab+' 正文不匹配')
        await back();assert.equal(await query.inputValue(),sample.name)
      }
      await click(p,'设置');await shot('设置');await click(main,'检查并同步数据')
      assert(await p.evaluate(()=>window.calls.some(c=>c[0]==='syncData')))
      await p.evaluate(()=>dispatchEvent(new CustomEvent('kimi-sync-finished',{detail:{ok:false}})))
      await click(main,'检查并同步数据');await p.evaluate(()=>dispatchEvent(new CustomEvent('kimi-sync-finished',{detail:{ok:true,changed:false}})))
      await back();await click(dock,'对局')
    }
    if(mini) await board(p,current,row,true)
    await more('选阵');await shot('原站顺序')
    const choices=panel.locator('.gd-results button')
    assert.deepEqual((await choices.allInnerTexts()).map(compact),current.comps.map(c=>compact(c.name)))
    await tap(choices);await click(panel,'避同行');await click(panel,'恢复显示')
    await click(panel,'锁阵');await click(panel,'置顶');await shot('锁阵')
    for(const t of ['站位','装备','过渡','变阵']){await click(nav,t);await shot('攻略'+t)}
    await more('手记')
    for(const k of ['开局散件','纹章','已购棋子']) {
      await click(panel,k);const counter=panel.locator('.gd-counter').first()
      const category=k==='开局散件'?'散件':'转职'
      if(k!=='已购棋子'&&!current.items.some(i=>i.category===category)) {
        assert.equal(await counter.count(),0);await shot(k+'缺证');continue
      }
      await tap(counter.locator('[aria-label^="增加"]'));assert((await counter.innerText()).includes('1'));await shot(k)
    }
    await more('强化')
    if(current.augments.length) {
      await click(panel,'＋ 候选 1');await tap(panel.locator('.gd-results button'));await click(panel,'选用');await shot('选用强化');await click(panel,'清除')
    } else {
      assert.match(await panel.innerText(),/暂未提供强化资料/);assert.equal(await panel.locator('.gd-results button').count(),0);await shot('强化缺证')
    }
    await click(nav,'更多');await shot('原站入口');await solver(panel,'求解器')
    await p.evaluate(()=>sessionStorage.setItem('qa-browser','yes'));await p.reload({waitUntil:'networkidle'})
    if(!mini) { await click(dock,'阵容');await tap(p.locator('.lu-open'));await solver(main,'打开求解器',true);await back();await click(dock,'对局') }
    await click(nav,'更多');await solver(panel,'求解器',true);await click(panel,'手记');await click(panel,'已购棋子');assert.match(await panel.innerText(),/×1/)
    await more('重置');await click(panel,'确认重置');await more('手记');assert.match(await panel.innerText(),/已记：无/)
    await shot('重置后');console.log(name,stats.taps,'次触控',stats.shots.length,'张截图')
  } catch(err) {
    await p.screenshot({path:join(out,name+'-失败.png')}).catch(()=>{})
    const error=String(err.stack).slice(0,900);report.errors.push({name,error});console.error(name,error)
  } finally {await ctx.close()}
}
try {
  for(const view of views) if(!process.env.QA_SIZES||process.env.QA_SIZES.split(',').includes(String(view[0]))) await run(view)
} finally {
  await browser.close();writeFileSync(join(out,'browser.json'),JSON.stringify(report,null,2))
}
if(!report.pages.length||report.errors.length)process.exitCode=1
