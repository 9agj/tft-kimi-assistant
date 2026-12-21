import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const read = file => readFile(new URL(`../${file}`, import.meta.url), 'utf8')
const url = 'https://hezo17.pages.dev/#solver'

test('Android 只将求解器交给非导出独立页面，保留普通外链和原有桥', async () => {
  const main = await read('android/src/com/kimi/tft/MainActivity.java')
  const manifest = await read('android/AndroidManifest.xml')
  assert.match(main, /SolverActivity\.URL\.equals\(url\)/)
  assert.match(main, /new Intent\(this, SolverActivity\.class\)/)
  assert.match(main, /Intent\.ACTION_VIEW/)
  assert.equal(main.match(/@JavascriptInterface/g)?.length, 12)
  assert.match(manifest, /<activity android:name="\.SolverActivity"[^>]*android:exported="false"/)
})

test('求解器使用原站顶层页面，不注入脚本或本地桥，允许触控缩放和退出', async () => {
  const page = await read('android/src/com/kimi/tft/SolverActivity.java')
  assert.ok(page.includes(`URL = "${url}"`))
  assert.match(page, /loadUrl\(URL\)/)
  assert.doesNotMatch(page, /addJavascriptInterface|evaluateJavascript|loadData|\.proceed\(|getIntent\(/)
  for (const setting of ['AllowFileAccess', 'AllowContentAccess', 'DisplayZoomControls'])
    assert.ok(page.includes(`set${setting}(false)`))
  for (const setting of ['BuiltInZoomControls', 'UseWideViewPort', 'DomStorageEnabled'])
    assert.ok(page.includes(`set${setting}(true)`))
  assert.match(page, /MIXED_CONTENT_NEVER_ALLOW/)
  assert.match(page, /"https"\.equals\(uri\.getScheme\(\)\)/)
  assert.match(page, /"hezo17\.pages\.dev"\.equals\(uri\.getAuthority\(\)\)/)
  assert.match(page, /finish\(\)/)
  assert.match(page, /\.destroy\(\)/)
})

test('桌面版求解器窗口隔离主应用 preload、Node 和新窗口权限', async () => {
  const main = await read('frontend/apps/electron/src/main/mainWIndow.ts')
  assert.ok(main.includes(`'${url}'`))
  assert.match(main, /details\.url === SOLVER_URL/)
  const child = main.match(/function openSolver\([\s\S]*?\n\}/)?.[0]
  assert.ok(child)
  assert.doesNotMatch(child, /preload:|shell\.openExternal/)
  for (const setting of ['sandbox: true', 'contextIsolation: true', 'nodeIntegration: false', 'setWindowOpenHandler', 'will-navigate', 'will-redirect', 'loadURL(SOLVER_URL)'])
    assert.ok(child.includes(setting), setting)
})
