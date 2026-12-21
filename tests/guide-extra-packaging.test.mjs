import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { access, readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { selectGuideExtraEntry } from '../frontend/apps/react/src/pages/CompDetailsPage/guideExtraSelection.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contentPath = path.join(root, 'frontend/apps/react/src/pages/CompDetailsPage/content.tsx')
const guideTabPath = path.join(root, 'frontend/apps/react/src/pages/CompDetailsPage/components/GuideTab/index.tsx')
const assetPath = path.join(root, 'frontend/apps/react/src/pages/CompDetailsPage/data/extra/guides-extra.json')
const buildOut = process.env.T142_GUIDE_BUILD_OUT

async function filesUnder(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(entries.map(async (entry) => {
    const target = path.join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(target) : [target]
  }))
  return nested.flat()
}

test('guide detail typing guards nullable comp ids and includes its ESM JSON module in the composite project', async () => {
  const content = await readFile(contentPath, 'utf8')
  const guideTab = await readFile(guideTabPath, 'utf8')
  const tsconfig = JSON.parse(await readFile(path.join(root, 'frontend/apps/react/tsconfig.app.json'), 'utf8'))
  assert.match(content, /const compId = comp\?\.compId/)
  assert.match(content, /const guideExtra = compId \? readGuideExtraGuide\(guideExtraDocument, compId/)
  assert.ok(tsconfig.include.includes('src/pages/CompDetailsPage/data/extra/guides-extra.json'))
  assert.match(guideTab, /sourceUrl: activeGuide\.teamUrl \?\? undefined/)
})

test('guide-extra is loaded as a lazy bundled module, never renderer-fetched from file://', async () => {
  const content = await readFile(contentPath, 'utf8')
  const guideTab = await readFile(guideTabPath, 'utf8')
  assert.match(content, /await import\('\.\/data\/extra\/guides-extra\.json'\)/)
  assert.doesNotMatch(content, /fetch\s*\(\s*new URL\(['"]\.\/data\/extra\/guides-extra\.json['"]\s*,\s*document\.baseURI/)
  assert.match(content, /return result\(undefined, true\)/, 'missing bundle must become an explicit unavailable result')
  assert.match(guideTab, /data-guide-binding="unqualified"/)
  assert.match(guideTab, /未绑定当前数据快照 manifest\/files，仅作参考/)
  assert.match(guideTab, /补充攻略未加载/)
  assert.match(guideTab, /未匹配内容保持空态/)
})

test('bundled guide asset matches the verified t149 rev2 source bytes', async () => {
  const bytes = await readFile(assetPath)
  assert.equal(bytes.byteLength, 6131472)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '53afd85a427aca2060783741d0fae22e7c42a303b15d6bc4e83d199e2ccc7f07')
})

test('missing and mismatched guide entries are rejected before rendering', () => {
  const validEntry = { source: 'opgg', compId: 'comp-a', title: 'guide A', guideSections: [] }
  assert.equal(selectGuideExtraEntry(undefined, 'comp-a', ['comp-a']), undefined, 'missing file/document has no renderable entry')
  assert.equal(selectGuideExtraEntry({ 'comp-a': validEntry }, 'comp-a', ['comp-b']), undefined, 'selected snapshot must contain the exact comp id')
  assert.equal(selectGuideExtraEntry({ 'comp-a': { ...validEntry, compId: 'comp-b' } }, 'comp-a', ['comp-a']), undefined, 'entry identity must match its selected key')
  assert.strictEqual(selectGuideExtraEntry({ 'comp-a': validEntry }, 'comp-a', ['comp-a']), validEntry)
})

test('renderer package contains local ESM references and the guide chunk for Electron loadFile', { skip: !buildOut }, async () => {
  const output = path.resolve(buildOut)
  const htmlFiles = ['index.html', 'overlay.html'].map(name => path.join(output, name))
  const packagedFiles = await filesUnder(output)
  const jsFiles = packagedFiles.filter(file => file.endsWith('.js'))
  assert.ok(jsFiles.length > 0, 'production bundle should emit JavaScript files')
  assert.ok(!packagedFiles.includes(path.join(output, 'data/extra/guides-extra.json')), 'guide data must be a compiled chunk, not a runtime JSON fetch')

  for (const htmlFile of htmlFiles) {
    const html = await readFile(htmlFile, 'utf8')
    const references = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)].map(match => match[1])
    assert.ok(references.length > 0, `${path.basename(htmlFile)} should reference packaged assets`)
    for (const reference of references) {
      assert.ok(!/^(?:https?:|\/\/|\/)/i.test(reference), `asset reference must be relative for file://: ${reference}`)
      const resolved = fileURLToPath(new URL(reference, pathToFileURL(htmlFile).href))
      await access(resolved)
    }
  }

  const source = JSON.parse(await readFile(assetPath, 'utf8'))
  const sample = Object.values(source).find(entry => entry && typeof entry.title === 'string')
  assert.ok(sample, 'source guide asset must contain at least one titled entry')
  const guideChunk = await Promise.any(jsFiles.map(async (file) => {
    const text = await readFile(file, 'utf8')
    if (!text.includes(sample.title)) throw new Error('not the guide chunk')
    return file
  }))
  assert.ok((await stat(guideChunk)).size > 0)
  await access(fileURLToPath(pathToFileURL(guideChunk)))

  for (const file of jsFiles) {
    const text = await readFile(file, 'utf8')
    for (const match of text.matchAll(/import\(["']([^"']+)["']\)/g)) {
      if (/^(?:https?:|data:)/i.test(match[1])) continue
      const resolved = fileURLToPath(new URL(match[1], pathToFileURL(file).href))
      await access(resolved)
    }
  }
})
