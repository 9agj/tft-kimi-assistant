package com.kimi.tft;

/** 让系统返回只关闭当前最上层可见内容。保持Web桥无需新增方法。 */
final class BackNavigation {
    private BackNavigation() {}
    static final String SCRIPT =
        "(()=>{const selector='[aria-label=\"返回阵容\"],[aria-label=\"关闭设置\"],[aria-label=\"关闭图鉴\"]';" +
        "const visible=b=>{if(b.disabled||b.closest('[hidden],[inert],[aria-hidden=\"true\"]'))return false;" +
        "for(let e=b;e;e=e.parentElement){const s=getComputedStyle(e);if(s.display==='none'||s.visibility==='hidden'||Number(s.opacity)===0)return false;}" +
        "const r=b.getBoundingClientRect();if(r.width<=0||r.height<=0)return false;" +
        "const x=Math.max(0,r.left)+Math.max(0,Math.min(innerWidth,r.right)-Math.max(0,r.left))/2;" +
        "const y=Math.max(0,r.top)+Math.max(0,Math.min(innerHeight,r.bottom)-Math.max(0,r.top))/2;" +
        "if(x>=innerWidth||y>=innerHeight||r.right<=0||r.bottom<=0)return false;" +
        "const hit=document.elementFromPoint(x,y);return hit===b||b.contains(hit);};" +
        "const levels=b=>{const a=[];for(let e=b;e;e=e.parentElement){const s=getComputedStyle(e);if(s.zIndex!=='auto')a.unshift(Number(s.zIndex)||0);}return a;};" +
        "const buttons=Array.from(document.querySelectorAll(selector)).filter(visible);" +
        "buttons.sort((a,b)=>{const x=levels(a),y=levels(b);for(let i=0;i<Math.max(x.length,y.length);i++){const d=(x[i]||0)-(y[i]||0);if(d)return d;}return a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1;});" +
        "const b=buttons.pop();if(!b)return false;b.click();return true;})()";
}
