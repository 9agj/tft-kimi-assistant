import assert from 'node:assert/strict'

// 核对实际显示顺序及每个格子的图像；重复棋子不按英雄名合并。
export async function board(page,site,comp,mini=false) {
  const selector=mini?'.gd-board [data-cell]':'.lu-cell[data-cell]'
  const actual=await page.locator(selector).evaluateAll(cells=>cells.map(cell=>{
    const rect=cell.getBoundingClientRect()
    return {cell:Number(cell.dataset.cell),x:rect.left,y:rect.top,w:rect.width,h:rect.height,
      images:[...cell.querySelectorAll('img')].map(img=>{
        const r=img.getBoundingClientRect()
        if(r.width<=0||r.height<=0||getComputedStyle(img).visibility==='hidden')return '不可见'
        return new URL(img.src).pathname.slice(1)
      })}
  }))
  assert.equal(actual.length,comp.positions.length?28:0,`${comp.name} 无证不画，有证保留整盘`)
  const positions=new Map(comp.positions.map(pos=>[pos.cell,pos]))
  const icon=(table,id)=>site[table].find(row=>row.id===id).icon
  const ordered=actual.toSorted((a,b)=>Math.abs(a.y-b.y)<2?a.x-b.x:a.y-b.y)
  for(const [index,row] of ordered.entries()) {
    assert.equal(row.cell,index+1,`${comp.name} 排列方向错误`)
    const pos=positions.get(row.cell)
    const expected=pos?[icon('champions',pos.unit),...pos.items.map(id=>icon('items',id))]:[]
    assert.deepEqual(row.images,expected,`${comp.name} 第${row.cell}格英雄或装备不符`)
    assert(row.w>0 && row.h>0,`${comp.name} 第${row.cell}格不可见`)
  }
  return actual.length
}
