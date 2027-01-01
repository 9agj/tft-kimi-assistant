import { build } from 'esbuild'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const [src, dest, mode] = process.argv.slice(2)
assert(src && dest && (!mode || mode === '--review'), '用法：node build.mjs 数据目录 新静态目录 [--review]')
const root = resolve(src), outdir = resolve(dest)
const manifest = JSON.parse(await readFile(join(root,'manifest.json'),'utf8'))
if (mode !== '--review') {
  assert.equal(manifest.schema,5)
  execFileSync(process.execPath,[join(import.meta.dirname,'qa/check.mjs'),root],{stdio:'inherit',timeout:120000})
}
await mkdir(outdir)
await mkdir(join(outdir,'icons'))
const seen = new Set()
for (const {path,sha256,size} of manifest.files) {
  assert(!seen.has(path) && /^[0-9a-f]{64}$/.test(sha256) && (path === 'snapshot.json' || path === `icons/${sha256}.png`))
  const bytes = await readFile(join(root,path))
  assert.equal(bytes.length,size)
  assert.equal(createHash('sha256').update(bytes).digest('hex'),sha256)
  await writeFile(join(outdir,path),bytes,{flag:'wx'})
  seen.add(path)
}
assert(seen.has('snapshot.json') && seen.size > 1)
await build({define:{__KIMI_REVIEW__:String(mode==='--review')},absWorkingDir:import.meta.dirname,entryPoints:{index:'client/shell/main.js',overlay:'client/guide/overlay.js'},outdir,bundle:true,platform:'browser',format:'esm',target:'chrome100',charset:'utf8',legalComments:'inline',loader:{'.svg':'dataurl'},minify:true,logLevel:'info'})
for (const page of ['index','overlay']) {
  const title = page === 'index' ? '基米助手' : '对局攻略'
  assert((await readFile(join(outdir,page+'.css'))).length)
  await writeFile(join(outdir,page+'.html'),`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#101722"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'"><title>${title}</title><link rel="stylesheet" href="./${page}.css"></head><body><div id="app"></div><script type="module" src="./${page}.js"></script></body></html>`)
}
await copyFile(join(import.meta.dirname,'node_modules/pinyin-pro/LICENSE'),join(outdir,'pinyin-license.txt'))
if (mode === '--review') await writeFile(join(outdir,'REVIEW_ONLY'),'仅限视觉对照')
else await writeFile(join(outdir,'manifest.json'),JSON.stringify(manifest))
