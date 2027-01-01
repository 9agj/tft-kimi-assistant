import assert from 'node:assert/strict'
import sharp from 'sharp'

const labels = {
  scaleAP:'法术加成',scaleAD:'物理加成',scaleHealth:'生命值',scaleAS:'攻击速度',
  scaleCrit:'暴击几率',scaleCritMult:'暴击伤害',scaleDA:'伤害增幅',scaleDR:'伤害减免',
  scaleSV:'全能吸血',scaleArmor:'护甲',scaleMR:'魔抗',scaleMana:'法力值',scaleManaRegen:'法力回复',goldCoins:'金币'
}
const glossary = {
  'K/DA':'虚拟女团', KDA:'虚拟女团', 'R&B(节奏布鲁斯)':'节奏布鲁斯','R&B':'节奏布鲁斯',
  'EMO，即情绪摇滚':'情绪摇滚',EMO:'情绪摇滚',BOYS:'男团','8-Bit':'8比特',
  'VILLAIN(反派)':'反派',VILLAIN:'反派','POP/STARS':'流行巨星','DRUM GO DUM':'鼓声轰鸣',
  "I'LL SHOW YOU":'让你见识','(WATCH ME)':'','(FIRESTARTER)':'','(GIRLS)':'',
  'A面':'正面','B面':'反面','X型':'交叉型','C位':'核心','DD街区':'刷新街区',
  'D干':'刷光','D个':'刷个','刷新.exe':'刷新程序',Drop:'节拍爆发',' III':'三级',' II':'二级'
}
export function zh(input, skill=false) {
  assert(typeof input==='string','图鉴缺少中文文本')
  let s=input.replace(/<br\s*\/?>/gi,'\n').replace(/([%\d])x/g,'$1×')
    .replaceAll('%i:scaleArmor%%i:scaleMR%','护甲和魔抗').replaceAll('%i:scaleAD%%i:scaleAP%','物理和法术加成')
    .replace(/%i:(\w+)%/g,(token,k,offset)=>{
      assert(Object.hasOwn(labels,k),'未确认的属性标记')
      if (!offset && /^\s*\+/.test(input.slice(token.length))) return ''
      return skill ? `（${labels[k]}）` : labels[k]
    })
  for(const [key,value] of Object.entries(glossary)) s=s.replaceAll(key,value)
  s=s.trim().replace(/\n+/g,'\n')
  assert(/\p{Script=Han}/u.test(s) && !/[\p{Script=Latin}<>_$@{}�]|\?\?|测试服|体验服/u.test(s.normalize('NFKC')),'中文资料含未确认内容')
  return s
}

export async function renderIcon(bytes) {
  assert(Buffer.isBuffer(bytes) && bytes.length>0 && bytes.length<=4194304,'图标大小不符')
  const image=sharp(bytes,{limitInputPixels:4194304,failOn:'warning'})
  const info=await image.metadata()
  assert(['svg','webp','jpeg','png'].includes(info.format) && (info.pages??1)===1 && info.width>=8 && info.height>=8,'图标格式不符')
  if(info.format==='svg') assert(!/<!ENTITY|<script|<foreignObject|href\s*=\s*["'](?!#)|url\(\s*(?!#)/i.test(bytes.toString()),'图标含外部资源')
  const png=await image.resize(128,128,{fit:'contain',background:'#00000000'}).toColourspace('srgb').ensureAlpha().png().toBuffer()
  const pixels=await sharp(png).raw().toBuffer()
  let first,contrast=false,visible=0
  for(let i=0;i<pixels.length;i+=4) if(pixels[i+3]>15){
    const color=pixels.readUInt32BE(i)
    first??=color
    contrast ||= first!==color
    visible++
  }
  assert(visible>=64 && (contrast || visible<128*128),'图标缺少可见内容')
  return png
}
