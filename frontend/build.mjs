import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'

import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
const icons = createRequire(import.meta.url)('lucide')
const names = [
  'Cat',
  'Settings2',
  'Layers',
  'Shield',
  'Swords',
  'Sparkles',
  'BookOpen',
  'Calculator',
  'Star',
  'ArrowLeft',
  'ChevronRight',
]
await mkdir('dist', { recursive: true })
await writeFile(
  'dist/icons.js',
  `export default ${JSON.stringify(Object.fromEntries(names.map((name) => [name, icons[name]])))}`,
)
await copyFile('node_modules/lucide/LICENSE', 'dist/lucide-license.txt')
for (const file of ['index.html', 'app.js', 'model.js', 'snapshot.js', 'style.css']) {
  const source = await readFile(`src/${file}`, 'utf8')
  await writeFile(
    `dist/${file}`,
    source
      .replace('../' + '../server/schema.mjs', './schema.js')
      .replace("from 'pinyin-pro'", "from './pinyin.js'"),
  )
}
await copyFile('dist/index.html', 'dist/overlay.html')
await copyFile('../server/schema.mjs', 'dist/schema.js')
const pinyin = await readFile('node_modules/pinyin-pro/dist/index.js', 'utf8')
await writeFile('dist/pinyin.js', pinyin + '\nexport const {pinyin}=globalThis.pinyinPro;\n')
await copyFile('node_modules/pinyin-pro/LICENSE', 'dist/pinyin-license.txt')
const shell = [
  'index.html',
  'overlay.html',
  'app.js',
  'model.js',
  'snapshot.js',
  'schema.js',
  'icons.js',
  'pinyin.js',
  'style.css',
]
const hash = createHash('sha256')
for (const file of shell) hash.update(await readFile(`dist/${file}`))
await writeFile(
  'dist/sw.js',
  `const shell=${JSON.stringify(shell)},version='kimi-ui-${hash.digest('hex')}'\n` +
    (await readFile('src/sw.js', 'utf8')),
)
