import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createValidationServer } from '../tools/serve-validation.mjs'

const root = path.resolve(process.env.KIMI_ROOT || new URL('..', import.meta.url).pathname)
const output = process.env.NATIVE_TEST_OUT
assert.ok(output && path.isAbsolute(output), 'NATIVE_TEST_OUT must explicitly select an evidence directory')
await fs.mkdir(output, { recursive: true })
const run = await fs.mkdtemp(path.join(output, 'native-'))
const javaRoot = path.join(root, 'android/src/com/kimi/tft')
const java = process.env.JAVA_BIN ?? 'java'
const sha = b => createHash('sha256').update(b).digest('hex')
const readJava = name => fs.readFile(path.join(javaRoot, name + '.java'), 'utf8')
function command(exe, args) {
  const r = spawnSync(exe, args, { encoding: 'utf8', timeout: 60000 })
  assert.equal(r.status, 0, `${exe}: ${r.error || r.stderr || r.stdout}`)
  return r.stdout
}
let backScript

test('真实JVM：共享阵容ID、D-02完整快照选择与单调版本', async () => {
  const source = `package com.kimi.tft;
public final class NativeContractProbe {
 static int n;
 static void ok(boolean condition,String label){if(!condition)throw new AssertionError(label);n++;}
 static SnapshotEligibility.Json manifest(String set,String version){
  java.util.Map<String,SnapshotEligibility.Json> m=new java.util.LinkedHashMap<String,SnapshotEligibility.Json>();
  m.put("set",SnapshotEligibility.Json.of(set));m.put("version",SnapshotEligibility.Json.of(version));
  return SnapshotEligibility.Json.object(m);
 }
 // Candidate qualification is an input fact, not a formal-source eligibility proof.
 static SnapshotEligibility.EligibilityResult admitted(){
  return new SnapshotEligibility.EligibilityResult("eligible","complete",java.util.Collections.<SnapshotEligibility.Issue>emptyList(),SnapshotEligibility.Json.object(),SnapshotEligibility.Json.object(),java.util.Collections.<String>emptySet());
 }
 static SnapshotSelection.Selection choose(String pointer,String cacheSet,String cacheVersion,String bundledSet,String bundledVersion){
  SnapshotSelection.CacheFacts cached=new SnapshotSelection.CacheFacts(cacheVersion,null,manifest(cacheSet,cacheVersion),admitted());
  return SnapshotSelection.choose(manifest(bundledSet,bundledVersion),admitted(),cached,pointer);
 }
 static boolean selected(SnapshotSelection.Selection actual,SnapshotSelection.Origin origin,String version){
  return actual.origin==origin && java.util.Objects.equals(actual.version,version)
   && (origin==SnapshotSelection.Origin.NONE ? !actual.usable() && actual.selected()==null && actual.candidates.size()==2 : actual.usable());
 }
 public static void main(String[] a){
  for(String id:new String[]{"comp_19_12_3_ranked","opgg_19_recommended_638","opgg_19_stats_0123456789abcdef0123456789abcdef"})ok(CompIds.isValid(id),id);
  for(String id:new String[]{"comp_19_12_3_pbe",null,"","comp_18_12_3_ranked","comp_19_12_3_live","../opgg_19_recommended_1","opgg_19_recommended_-1","opgg_19_recommended_0","opgg_19_recommended_00","opgg_19_recommended_01","opgg_19_recommended_1/extra","opgg_19_recommended_1?x=1","opgg_19_stats_ABCDEF0123456789abcdef0123456789","opgg_19_stats_0123","opgg_20_recommended_1","opgg_19_recommended_1\\n"})ok(!CompIds.isValid(id),String.valueOf(id));
  String old="20261203T053611-429",pack="20261204T173000-531",newer="20261205T010000-531";
  ok(selected(choose(old,"TFTSet19",old,"TFTSet19",pack),SnapshotSelection.Origin.BUNDLED,pack),"D02 old cache loses to new APK");
  ok(selected(choose(newer,"TFTSet19",newer,"TFTSet19",pack),SnapshotSelection.Origin.CACHED,newer),"newer cached stays");
  ok(selected(choose(pack,"TFTSet19",pack,"TFTSet19",pack),SnapshotSelection.Origin.CACHED,pack),"same version cache wins");
  ok(selected(choose(old,"TFTSet18",old,"TFTSet19",pack),SnapshotSelection.Origin.BUNDLED,pack),"wrong set");
  ok(selected(choose(old,"TFTSet19",newer,"TFTSet19",pack),SnapshotSelection.Origin.BUNDLED,pack),"pointer mismatch");
  ok(selected(choose(old,null,null,"TFTSet19",pack),SnapshotSelection.Origin.BUNDLED,pack),"corrupt cache metadata");
  ok(selected(choose(old,"TFTSet19",old,null,null),SnapshotSelection.Origin.CACHED,old),"valid cache with invalid package metadata");
  ok(selected(choose("",null,null,null,null),SnapshotSelection.Origin.NONE,null),"neither valid returns NONE");
  ok(!SnapshotSelection.isValid("TFTSet19","../escape"),"path version");
  ok(!SnapshotSelection.isValid("TFTSet19",String.join("",java.util.Collections.nCopies(81,"x"))),"long version");
  System.out.println("checks="+n);
  System.out.print(BackNavigation.SCRIPT);
 }
}
`
  const probe = path.join(run, 'NativeContractProbe.java')
  await fs.writeFile(probe, source)
  command(java, ['-m', 'jdk.compiler/com.sun.tools.javac.Main', '--release', '8', '-encoding', 'UTF-8', '-d', run, ...['CompIds', 'SnapshotEligibility', 'SnapshotSelection', 'BackNavigation'].map(n => path.join(javaRoot, n + '.java')), probe])
  const stdout = command(java, ['-cp', run, 'com.kimi.tft.NativeContractProbe'])
  assert.match(stdout, /^checks=29\n/)
  backScript = stdout.slice(stdout.indexOf('\n') + 1)
  await fs.writeFile(path.join(run, 'jvm.txt'), stdout)
})

test('系统返回：真实浏览器最上层/可见关闭控件，三种标签', async () => {
  assert.ok(backScript)
  const module = process.env.PLAYWRIGHT_MODULE || path.join(root, 'tools/node_modules/playwright/index.mjs')
  const { chromium } = await import(pathToFileURL(module))
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'], headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 800 } })
    const button = (label, style = '') => `<button aria-label="${label}" style="${style}" onclick="this.dataset.clicked='yes'">${label}</button>`
    await page.setContent('<p>无关闭层</p>')
    assert.equal(await page.evaluate(backScript), false)
    for (const label of ['返回阵容', '关闭设置', '关闭图鉴']) {
      await page.setContent(button(label))
      assert.equal(await page.evaluate(backScript), true)
      assert.equal(await page.locator('button').getAttribute('data-clicked'), 'yes')
    }
    for (const attr of ['hidden', 'inert', 'aria-hidden="true"', 'style="display:none"', 'style="visibility:hidden"', 'style="opacity:0"']) {
      await page.setContent(`<div ${attr}>${button('关闭图鉴')}</div>`)
      assert.equal(await page.evaluate(backScript), false, attr)
    }
    await page.setContent(`${button('返回阵容')}<div style="position:fixed;inset:0;z-index:50;background:#101816">${button('关闭设置')}</div><div style="position:fixed;inset:0;z-index:70;background:#22302a">${button('关闭图鉴')}</div>`)
    assert.equal(await page.evaluate(backScript), true)
    assert.equal(await page.locator('[data-clicked=yes]').getAttribute('aria-label'), '关闭图鉴')
    await page.setContent(`${button('关闭图鉴','position:fixed;top:20px;left:20px;z-index:90')}${button('关闭设置','position:fixed;top:100px;left:20px;z-index:50')}`)
    assert.equal(await page.evaluate(backScript), true)
    assert.equal(await page.locator('[data-clicked=yes]').getAttribute('aria-label'), '关闭图鉴')
  } finally { await browser.close() }
})

test('原生接线、同步完整性边界、12桥、版号与窗口语义保持', async () => {
  const [main, overlay, sync, local, manifest, styles] = await Promise.all([readJava('MainActivity'),readJava('OverlayService'),readJava('DataSync'),readJava('LocalServer'),fs.readFile(path.join(root,'android/AndroidManifest.xml'),'utf8'),fs.readFile(path.join(root,'android/res/values/styles.xml'),'utf8')])
  assert.match(main, /CompIds\.isValid\(compId\)/)
  assert.match(overlay, /CompIds\.isValid\(comp\)/)
  assert.match(main, /evaluateJavascript\(BackNavigation\.SCRIPT/)
  assert.equal((main.match(/@JavascriptInterface/g)||[]).length,12)
  assert.match(sync, /publish\(computeSelection\(\)\);/)
  assert.match(sync, /return SnapshotSelection\.choose\(\s+bundled == null \? null : bundled\.manifest,\s+bundled == null \? null : bundled\.eligibility, cache, expected\);/)
  assert.match(sync, /this\.selection = chosen;\s+this\.loading = false;/)
  assert.match(sync, /^    private static final long MAX_MANIFEST = 1024 \* 1024;$/m)
  assert.match(sync, /^        byte\[\] raw = download\(CLOUD \+ "manifest\.json", MAX_MANIFEST\);$/m)
  assert.match(sync, /version\.compareTo\(current\.version\) < 0/)
  assert.match(sync, /version\.equals\(current\.version\)/)
  for (const clause of ['private static final long MAX_BUNDLE = 20L * 1024 * 1024;', 'if (!SnapshotEligibility.integer(bundle == null ? null : bundle.get("size"))\n                || size > MAX_BUNDLE) throw new IOException("Oversized bundle");', 'byte[] zip = download(CLOUD + route, (int) MAX_BUNDLE);', 'private static final long MAX_ENTRY = 20L * 1024 * 1024;', 'if (!SnapshotEligibility.integer(file.get("size")) || fileSize > MAX_ENTRY) {\n                throw new IOException("Data limit exceeded");\n            }', 'private static final int MAX_FILES = 500;', 'files.list().size() > MAX_FILES', 'private static final long MAX_TOTAL = 64L * 1024 * 1024;', 'if (entryTotal > MAX_ENTRY || total > MAX_TOTAL) throw new IOException("Data limit exceeded");', 'long[] expected = declared.get(name);', 'if (expected == null || !seen.add(name) || seen.size() > MAX_FILES) {', 'if (seen.size() != declared.size()) throw new IOException("Incomplete data snapshot");', 'if (!fileSha.equals(str(manifestFile(manifest, path), "sha256"))) throw new IOException("Data checksum mismatch");', 'stage.renameTo(ready)', 'File ready = new File(datasets, dirName);', 'if (!prefs.edit().putString("data-version", dirName).commit()) throw new IOException("Snapshot pointer failed");']) assert.ok(sync.includes(clause),clause)
  const readApi = sync.slice(sync.indexOf('    public byte[] readApi'),sync.indexOf('    public String status'))
  assert.match(readApi, /if \(current != null && current\.usable\(\) && SnapshotEligibility\.apiPath\(path\) && current\.declares\(path\)\)/)
  assert.match(readApi, /if \(current\.dir != null\) \{\s+File root = readyRoot\(current\.dir\);\s+File file = new File\(root, path\)\.getCanonicalFile\(\);/)
  assert.match(readApi, /if \(file\.getPath\(\)\.startsWith\(root\.getPath\(\) \+ File\.separator\) && file\.isFile\(\)\) \{\s+return read\(file, MAX_API\);/)
  assert.match(readApi, /if \(data != null && sha\(data\)\.equals\(current\.fileShas\.get\(path\)\)\) return data;/)
  assert.match(readApi, /catch \(Exception e\) \{[^}]*\}\s+return null;/)
  assert.match(readApi, /if \(loading \|\| !bundledFeedAllowed \|\| \(current != null && current\.usable\(\)\)\) return null;/)
  assert.match(readApi, /declared != null && SnapshotEligibility\.apiPath\(path\)/)
  assert.match(readApi, /data != null && declared\.size >= 0 && data\.length == declared\.size && sha\(data\)\.equals\(declared\.sha256\)/)
  const readFile = sync.slice(sync.indexOf('    private static byte[] read('),sync.indexOf('    private static void write('))
  assert.match(readFile, /^        FileInputStream input = new FileInputStream\(file\);$/m)
  assert.match(readFile, /^            return bytes\(input, \(int\) limit\);$/m)
  assert.match(local, /bytes = data\.readApi\(name\)/)
  assert.match(local, /if \(bytes == null\).*reply\(client, 404/)
  assert.match(manifest, /package="com\.kimi\.tft" android:versionCode="60" android:versionName="1\.7\.0"/)
  assert.match(manifest, /minSdkVersion="26" android:targetSdkVersion="34"/)
  assert.match(styles, /windowBackground">#101816/)
  for (const clause of ['dp(352)','dp(470)','dp(54)','Math.max(.45f','setMax(55)','TYPE_APPLICATION_OVERLAY','Settings.canDrawOverlays']) assert.ok(overlay.includes(clause),clause)
  await fs.writeFile(path.join(run,'native-source-sha.json'), JSON.stringify({ main:sha(main),overlay:sha(overlay),dataSync:sha(sync),manifest:sha(manifest) },null,2))
})

test('隔离HTTP：显式根、路由、HEAD、PNG回落、写入和逃逸阻断', async () => {
  const fixture = path.join(run,'server-fixture')
  const env = { KIMI_ROOT:path.join(fixture,'project'), DIST_ROOT:path.join(fixture,'web'), ASSETS_ROOT:path.join(fixture,'assets'), DATA_ROOT:path.join(fixture,'data'), OUT_ROOT:path.join(fixture,'out'), PORT:'0' }
  for (const p of Object.values(env).filter(p=>path.isAbsolute(p))) await fs.mkdir(p,{recursive:true})
  await fs.mkdir(path.join(env.DATA_ROOT,'api'))
  await fs.mkdir(path.join(env.ASSETS_ROOT,'cdn'))
  await fs.writeFile(path.join(env.DIST_ROOT,'index.html'),'<main>isolated</main>')
  await fs.writeFile(path.join(env.DIST_ROOT,'logo.webp'),'web-logo-fixture')
  await fs.writeFile(path.join(env.DATA_ROOT,'manifest.json'),'{"version":"fixture"}')
  await fs.writeFile(path.join(env.DATA_ROOT,'api/comps.json'),'{"success":true,"data":[]}')
  await fs.writeFile(path.join(env.ASSETS_ROOT,'cdn/x.webp'),'webp-fixture')
  await fs.symlink('/etc/passwd',path.join(env.DIST_ROOT,'escape'))
  await assert.rejects(()=>createValidationServer({...env, PORT:'8798'}),/test port/)
  await assert.rejects(()=>createValidationServer({...env, DIST_ROOT:''}),/explicit absolute/)
  await fs.mkdir(path.join(env.KIMI_ROOT,'android/assets'),{recursive:true})
  await assert.rejects(()=>createValidationServer({...env, ASSETS_ROOT:path.join(env.KIMI_ROOT,'android/assets')}),/production/)
  for (const key of ['DIST_ROOT','ASSETS_ROOT','DATA_ROOT','OUT_ROOT']) {
    await assert.rejects(()=>createValidationServer({...env, [key]:env.KIMI_ROOT}),/production/,key+' ancestor')
  }
  const {server}=await createValidationServer(env)
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base=`http://127.0.0.1:${server.address().port}`
  try {
    assert.equal(await fetch(base+'/').then(r=>r.text()),'<main>isolated</main>')
    assert.equal(await fetch(base+'/api/comps').then(r=>r.status),200)
    assert.equal(await fetch(base+'/api/manifest.json').then(r=>r.text()),'{"version":"fixture"}')
    assert.equal(await fetch(base+'/cdn/x.png').then(r=>r.text()),'webp-fixture')
    const webLogo=await fetch(base+'/logo.png');assert.equal(webLogo.status,200);assert.equal(webLogo.headers.get('content-type'),'image/webp');assert.equal(await webLogo.text(),'web-logo-fixture')
    assert.equal(await fetch(base+'/escape').then(r=>r.status),400)
    assert.equal(await fetch(base+'/missing').then(r=>r.status),404)
    assert.equal(await fetch(base+'/',{method:'POST'}).then(r=>r.status),405)
    const head=await fetch(base+'/',{method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'')
  } finally { await new Promise(resolve=>server.close(resolve)) }
})

test('隔离prepare：真实资格门拒绝非法快照且不创建输出', async () => {
  const fixture = path.join(run,'prepare-gate')
  const rootDir=path.join(fixture,'project'),data=path.join(fixture,'snapshot'),dist=path.join(fixture,'web'),assets=path.join(fixture,'output')
  for(const p of [path.join(rootDir,'android/assets/api'),path.join(rootDir,'android/assets/www'),path.join(rootDir,'android/assets/art'),path.join(data,'api'),dist])await fs.mkdir(p,{recursive:true})
  await fs.writeFile(path.join(rootDir,'android/assets/api/old.json'),'old')
  await fs.writeFile(path.join(rootDir,'android/assets/www/index.html'),'old-ui')
  await fs.writeFile(path.join(rootDir,'android/assets/art/cat.png'),'cat')
  await fs.writeFile(path.join(data,'api/comps.json'),'new-data')
  await fs.writeFile(path.join(data,'manifest.json'),'new-manifest')
  await fs.writeFile(path.join(dist,'index.html'),'new-ui')
  const env={...process.env,KIMI_ROOT:rootDir,DATA_ROOT:data,DIST_ROOT:dist,ASSETS_ROOT:assets}
  const before=await fs.readFile(path.join(data,'manifest.json'))
  const first=spawnSync(process.execPath,[path.join(root,'tools/prepare_assets.mjs')],{env,encoding:'utf8'})
  assert.notEqual(first.status,0,first.stdout)
  assert.match(first.stderr,/manifest 不是合法 JSON/)
  await assert.rejects(()=>fs.stat(assets),{code:'ENOENT'})
  assert.deepEqual(await fs.readFile(path.join(data,'manifest.json')),before)
  assert.equal(await fs.readFile(path.join(data,'api/comps.json'),'utf8'),'new-data')
  assert.equal(await fs.readFile(path.join(rootDir,'android/assets/www/index.html'),'utf8'),'old-ui')
})
test('隔离prepare：资格门替身下复制新快照/新web且源保持、复跑显式报错', async () => {
  const fixture = path.join(run,'prepare-io')
  const rootDir=path.join(fixture,'project'),data=path.join(fixture,'snapshot'),dist=path.join(fixture,'web'),assets=path.join(fixture,'output')
  for(const p of [path.join(rootDir,'android/assets/api'),path.join(rootDir,'android/assets/www'),path.join(rootDir,'android/assets/art'),path.join(data,'api'),dist])await fs.mkdir(p,{recursive:true})
  await fs.writeFile(path.join(rootDir,'android/assets/api/old.json'),'old')
  await fs.writeFile(path.join(rootDir,'android/assets/www/index.html'),'old-ui')
  await fs.writeFile(path.join(rootDir,'android/assets/art/cat.png'),'cat')
  await fs.writeFile(path.join(data,'api/comps.json'),'new-data')
  await fs.writeFile(path.join(data,'manifest.json'),'new-manifest')
  await fs.writeFile(path.join(dist,'index.html'),'new-ui')
  const env={...process.env,KIMI_ROOT:rootDir,DATA_ROOT:data,DIST_ROOT:dist,ASSETS_ROOT:assets}
  // Scoped stand-in for the shared eligibility gate only: it proves downstream copy/keep/EEXIST
  // I/O, not production or formal-source eligibility (real gate is the previous test).
  const mock='data:text/javascript,'+encodeURIComponent('export async function verifySnapshotAt() { return { status: "eligible", coverage: "complete", issues: [] } }')
  const hook='export async function resolve(specifier, context, next) {\n'+
    `  if (specifier === '../server/snapshot-validation.mjs') return { url: ${JSON.stringify(mock)}, shortCircuit: true }\n`+
    '  return next(specifier, context)\n}'
  const loader='data:text/javascript,'+encodeURIComponent("import { register } from 'node:module'\nregister("+JSON.stringify('data:text/javascript,'+encodeURIComponent(hook))+")")
  const runPrepare=()=>spawnSync(process.execPath,['--import',loader,path.join(root,'tools/prepare_assets.mjs')],{env,encoding:'utf8'})
  const first=runPrepare()
  assert.equal(first.status,0,first.stderr)
  assert.equal(await fs.readFile(path.join(assets,'api/manifest.json'),'utf8'),'new-manifest')
  assert.equal(await fs.readFile(path.join(assets,'www/index.html'),'utf8'),'new-ui')
  assert.equal(await fs.readFile(path.join(rootDir,'android/assets/www/index.html'),'utf8'),'old-ui')
  assert.equal(await fs.readFile(path.join(assets,'art/cat.png'),'utf8'),'cat')
  assert.equal(await fs.readFile(path.join(data,'manifest.json'),'utf8'),'new-manifest')
  const second=runPrepare()
  assert.notEqual(second.status,0);assert.match(second.stderr,/EEXIST/)
})
