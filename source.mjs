import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'

const exec = promisify(execFile)
export const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const origins = new Map([
  ['op.gg', /^\/zh-cn\/tft\//],
  ['www.metatft.com', /^\/comps(?:\/|$)/],
  ['cdn.metatft.com', /^\/file\/metatft\/(champions|traits|items|augments)\/[\w+-]+\.png$/i],
  ['c-tft-api.op.gg', /^\/img\/set\/[1-9]\d*\//],
  ['tft-api.op.gg', /^\/api\/v3\/meta\/augment-icons\//],
  ['api-hc.metatft.com', /^\/tft-(?:comps|stat)-api\//],
])
export function sourceURL(raw) {
  const u = new URL(raw)
  assert(u.protocol === 'https:' && !u.port && !u.username && !u.password && !u.hash && origins.get(u.hostname)?.test(u.pathname), '非授权数据地址')
  assert(!/pbe|_latest|%2f|%5c|%25|[\x00-\x1f]/i.test(u.pathname) && !/pbe|_latest|token|secret|password|api_key/i.test(decodeURIComponent(u.pathname+u.search)), '数据来源标记不合规')
  return u
}
export function reader(inputs) {
  return async raw => {
    const u = sourceURL(raw)
    const max = 32*1024*1024
    let data
    for (let attempt=0;attempt<3;attempt++) {
      let stdout
      try {
        const response = await exec('curl',['-q','-4','-sS','--globoff','--proto','=https','--compressed','--connect-timeout','12','--max-time','40','--max-filesize',String(max),'--write-out','%{http_code}','--',u.href],{encoding:'buffer',timeout:45000,maxBuffer:max+3})
        stdout = response.stdout
      } catch (err) {
        if (attempt<2 && [6,7,18,28,52,56,92].includes(err.code)) continue
        throw new Error(`${u.hostname} 读取失败（${err.code ?? '请求中断'}）`)
      }
      const status = Number(stdout.subarray(-3).toString())
      if (attempt<2 && ([408,502,503,504].includes(status) || (status===200 && stdout.length===3))) continue
      assert(status===200 && stdout.length>3,`${u.hostname} 未返回完整内容，状态 ${status}`)
      data=stdout.subarray(0,-3)
      break
    }
    assert(data)
    inputs.push({url:u.href,at:new Date().toISOString(),sha256:hash(data),size:data.length})
    return data
  }
}
