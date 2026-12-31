import { mkdir, copyFile, readdir, readFile, writeFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { resolve, join } from 'node:path'

if (!process.argv[2]) throw Error('请指定静态输出目录')
const web = import.meta.dirname
const guide = resolve(web, '../guide')
const root = resolve(process.argv[2])
if ([web, guide, resolve(web, '..')].includes(root)) throw Error('请勿覆盖源码')
const files = await readdir(guide)
for (const file of ['overlay.html', 'solver.js', 'guide.css']) {
  if (!files.includes(file)) throw Error(`缺少攻略模块 ${file}`)
}
await mkdir(join(root, 'guide'), { recursive: true })
for (const file of ['index.html', 'app.js', 'views.js', 'app.css'])
  await copyFile(join(web, file), join(root, file))
const model = await readFile(join(web, 'model.js'), 'utf8')
await writeFile(
  join(root, 'model.js'),
  model.replace("from 'pinyin-pro'", "from './pinyin.js'"),
)
const dependency = join(web, 'node_modules/pinyin-pro')
await build({stdin:{contents:`export {pinyin} from 'pinyin-pro'`,resolveDir:web},bundle:true,format:'esm',minify:true,outfile:join(root,'pinyin.js')})
await copyFile(join(dependency, 'LICENSE'), join(root, 'pinyin-license.txt'))
await copyFile(join(guide, 'overlay.html'), join(root, 'overlay.html'))
for (const file of files.filter(
  (f) => f === 'guide.css' || (f.endsWith('.js') && !f.endsWith('.test.js')),
)) {
  await copyFile(join(guide, file), join(root, 'guide', file))
}
