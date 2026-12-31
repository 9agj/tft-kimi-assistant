// node qa/browser.mjs <静态根>，仅加载本地已验收资产，不允许外联。
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {checkText,verify} from './check.mjs'
const root=resolve(process.argv[2] || '.')
const proof=verify(root)
const data=JSON.parse(readFileSync(join(root,'snapshot.json')))
const {chromium}=await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_ENTRY || join(import.meta.dirname,'../../../单源重构/界面验证/node_modules/playwright/index.mjs'))))
const origin='https://qa.invalid/'
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME || '/opt/google/chrome/chrome'})
const ids=new Set(['champions','items','traits','augments','comps'].flatMap(k=>data[k].map(r=>r.id)))
console.log(browser.version(),proof)
const errors=[]
async function open(width,height,path,broken=false){
  const context=await browser.newContext({viewport:{width,height},hasTouch:true,isMobile:true,locale:'zh-CN',serviceWorkers:'block'})
  let fail=broken
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url()), file=url.pathname.slice(1)
    if(url.origin+'/'!==origin || !/^(?:guide\/|icons\/)?[\w.-]+\.(?:js|html|css|json|png)$/.test(file)){
      errors.push(`非本地资源 ${url.pathname}`);return route.abort()
    }
    if(fail && file==='snapshot.json') return route.abort()
    await route.fulfill({path:join(root,file)})
  })
  const p=await context.newPage()
  p.setDefaultTimeout(4000)
  p.on('pageerror',e=>errors.push(e.message))
  p.on('dialog',async d=>{try{checkText(d.message(),'弹窗')}catch(e){errors.push(e.message)}await d.dismiss()})
  await p.addInitScript(()=>{
    window.qaMessages=[]
    new MutationObserver(records=>{
      for(const r of records) for(const n of r.addedNodes){
        if(n.nodeType===1 && n.matches('[role=alert],[role=status],[aria-live],.toast')) window.qaMessages.push(n.innerText)
      }
    }).observe(document,{childList:true,subtree:true})
  })
  await p.goto(origin+path,{waitUntil:'networkidle'})
  const text=async label=>{
    const result=await p.evaluate(()=>{
      const values=[document.title,document.body.innerText,...window.qaMessages.splice(0)]
      for(const e of document.querySelectorAll('[alt],[title],[placeholder],[aria-label],[aria-description],[aria-valuetext],input[type=button],input[type=submit]')){
        for(const attr of ['alt','title','placeholder','aria-label','aria-description','aria-valuetext']) if(e.hasAttribute(attr)) values.push(e.getAttribute(attr))
        if(['button','submit'].includes(e.type)&&e.tagName==='INPUT') values.push(e.value)
      }
      const missing=[...document.querySelectorAll('button,input,select,[role=button]')].filter(e=>e.checkVisibility({contentVisibilityAuto:true,visibilityProperty:true}) && !e.closest('details:not([open])') && !e.innerText.trim() && !e.labels?.length && !e.querySelector('img[alt]:not([alt=""])') && !['aria-label','aria-labelledby','title','placeholder'].some(k=>e.getAttribute(k)?.trim())).map(e=>e.outerHTML.slice(0,110))
      return {values,missing,overflow:document.documentElement.scrollWidth-innerWidth,images:[...document.images].filter(i=>i.complete&&!i.naturalWidth).map(i=>i.src)}
    })
    assert(result.overflow<=1,`${label} 横溢 ${result.overflow}`)
    assert.deepEqual(result.missing,[],`${label} 无名称控件 ${result.missing.slice(0,2)}`)
    assert.deepEqual(result.images,[],`${label} 缺图`)
    checkText(result.values[1],label)
    for(const val of result.values) if(val?.trim()){
      checkText(val,label,false)
      for(const m of val.matchAll(/\d{6,}/g)) assert(!ids.has(m[0]),`${label} 泄漏标识`)
    }
    assert.deepEqual(errors,[])
    return result.values[1]
  }
  const tap=async (target,label)=>{await target.first().tap();return text(label)}
  const exact=(s,scope=p)=>scope.getByText(s,{exact:true})
  const click=(s,scope)=>tap(exact(s,scope),s)
  return {p,text,tap,exact,click,restore:()=>{fail=false},close:()=>context.close()}
}
async function guide(t){
  const {p,tap,click,text}=t, module=p.locator('.km-guide'), nav=module.locator('.kg-nav')
  await module.waitFor()
  for(const name of ['推荐','手记','攻略','站位','出装','过渡','变阵','强化','求解']){
    await click(name,nav)
    if(name==='推荐') await tap(module.locator('.kg-pick'),'打开推荐')
    if(name==='手记'){
      const before=await text('手记')
      assert.notEqual(await click('＋',module.locator('.kg-count').first()),before,'手记未更新')
      await click('－',module.locator('.kg-count').first())
    }
    if(name==='强化'){
      await click('候选一',module);await tap(module.locator('.kg-option'),'选择强化');await click('选用',module)
    }
  }
  await click('推荐',nav);await click('重置本局',module);await click('确认重置',module)
}
async function main(t){
  const {p,tap,text,click}=t
  await text('首页')
  const nav=p.locator('nav').filter({hasText:'求解器'}).first()
  for(const [name,table,field] of [['英雄','champions','ability'],['装备','items','description'],['强化','augments','description'],['羁绊','traits','description']]){
    await click(name,nav)
    const search=p.locator('input[type=search]:visible,input[placeholder*=搜索]:visible').first()
    const row=data[table].find(r=>!r.special && !r.components?.length && data[table].filter(other=>other.name===r.name).length===1)
    assert(row,`${name} 无独立记录`)
    await search.fill('绝无此记录的中文查询');await text('空态')
    assert.equal(await p.getByText(row.name,{exact:true}).count(),0)
    await search.fill(row.name)
    await tap(p.locator(`.entry[data-open="${table}/${row.id}"]`),name+"详情")
    const body=await p.locator("dialog").innerText()
    assert(body.replace(/\s/g,'').includes(row[field].replace(/\s/g,'').slice(0,8)),`${name} 点击未呈现真实正文`)
    await p.reload({waitUntil:'networkidle'})
  }
  await click('阵容',nav)
  for(const [source,label] of [['meta','排位聚类榜'],['op','全球攻略榜']]){
    await p.locator("select[data-filter=source]").selectOption(source);await text(label)
    const folded=p.locator("details[data-grade]:not([open])")
    const groups=await folded.count()
    for(let i=0;i<groups;i++){
      const group=folded.first()
      await tap(group.locator("summary"),label+"展开低登场")
      assert.equal(await folded.count(),groups-i-1)
    }
    console.log(label,"已展开核对折叠组",groups)
    const row=data.comps.find(c=>c.source===source && !data.comps.some(o=>o.source!==source && o.name===c.name))
    assert(row,`${label} 无独立记录`)
    await p.locator('input[placeholder*=搜索]:visible').first().fill(row.name)
    const entry=p.locator(`.entry[data-open="comps/${source}:${row.id}"]`)
    await entry.waitFor({state:"attached"})
    if(!await entry.isVisible()) await entry.locator("xpath=ancestor::details/summary").tap()
    await tap(entry,"阵容详情")
    await tap(p.locator("dialog [data-fav]"),"收藏")
    assert.equal(await p.locator("dialog [data-fav]").getAttribute("aria-pressed"),"true")
    const states=new Set()
    for(const name of ['概览','攻略','英雄','装备','过渡','变阵','趋势','克制','站位']){
      const body=await tap(p.locator("dialog [data-tab]").filter({hasText:new RegExp(`^${name}$`)}),name)
      const detail=await p.locator("dialog").innerText()
      if(name==="趋势" && source==="op" && row.trends.length){
        assert(!/逐日|每日|\d{4}-\d{2}-\d{2}/.test(detail))
        for(const v of row.trends)assert(new RegExp(`${v.window}\\s*小时`).test(detail),"缺少窗口单位")
      }
      if(name==="趋势" && source==="meta") for(const v of row.trends) assert(detail.includes(v.day),"排位缺日序列")
      assert(detail.includes(row.name),`${name} 串阵容`);states.add(detail)
    }
    assert.equal(states.size,9,'详情页签未切换')
    await p.reload({waitUntil:'networkidle'})
    await click('阵容',nav)
  }
  await click('求解器',nav);await guide(t)
}
try{
  for(const [width,height,path,run] of [
    ...[[320,568],[390,844],[768,1024],[844,390],[1280,720]].map(s=>[...s,'index.html',main]),
    ...[[250,166],[350,208],[416,252],[352,426]].map(s=>[...s,'overlay.html',guide])]){
    const t=await open(width,height,path)
    try{await run(t); console.log(path,width,height,'交互完成')}finally{await t.close()}
  }
  for(const path of ['index.html','overlay.html']){
    const t=await open(390,844,path,true)
    try{
      await t.text('离线异常');t.restore()
      await t.p.getByRole("button",{name:/^(重试|重新读取)$/}).first().tap()
      await t.p.getByRole("button",{name:/^求解(器)?$/}).first().waitFor()
      await t.p.waitForLoadState('networkidle');assert.match(await t.text('恢复'),/求解/)
    }finally{await t.close()}
  }
  assert.deepEqual(errors,[])
}finally{await browser.close()}
