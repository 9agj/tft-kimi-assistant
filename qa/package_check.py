"""只读：python3 -B qa/package_check.py 新包.apk 正式静态根 3.0.0.apk [发布SHA256]。支持 ANDROID_BUILD_TOOLS、JAVA_HOME。"""
import hashlib
import json
import os
import re
import subprocess
import sys
import zipfile
from pathlib import Path

PIN = 'dafdc81c04220790e0850bc4e037c4284a25636a44d344d4dabf29f648d12f76'
PREVIOUS = 'ea1ddce353bef7a0dae488fc106df1c1862009742f5a1435868a4cb7d731a546'
PERMISSIONS = {'SYSTEM_ALERT_WINDOW', 'INTERNET', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_SPECIAL_USE', 'POST_NOTIFICATIONS'}
WEB = {'index.html','overlay.html','index.js','index.css','overlay.js','overlay.css','manifest.json','snapshot.json','pinyin-license.txt'}
NATIVE = {'AndroidManifest.xml', 'resources.arsc', 'classes.dex', 'res/drawable/kimi.xml'}


def require(ok, detail):
    if not ok:
        raise ValueError(detail)


def sha(content):
    return hashlib.sha256(content).hexdigest()


def tool(name, *args):
    base = Path(__file__).resolve().parents[3] / '单源重构/原生测试'
    directory = Path(os.environ.get('ANDROID_BUILD_TOOLS', base / 'sdk/build-tools/35.0.0'))
    env = dict(os.environ, LC_ALL='C.UTF-8')
    env.setdefault('JAVA_HOME', str(base / 'amazon-corretto-17.0.21.1.2-linux-x64'))
    env['PATH']=str(Path(env['JAVA_HOME'])/'bin')+os.pathsep+env['PATH']
    return subprocess.check_output([directory / name, *args], text=True, timeout=90, env=env)


def identity(apk, code, version):
    signature = tool('apksigner','verify','--verbose','--print-certs',apk)
    pins = re.findall(r'^Signer #\d+ certificate SHA-256 digest: ([0-9a-f]+)$',signature,re.M)
    require(pins == [PIN] and re.search(r'Verified using v2 scheme .*: true',signature), '签名证书或签名方案不符')
    info = tool('aapt','dump','badging',apk)
    require(info.startswith(f"package: name='com.kimi.tft.standalone' versionCode='{code}' versionName='{version}'"),'版本或独立包身份不匹配')
    for expected in ["sdkVersion:'26'", "targetSdkVersion:'35'", "application-label:'基米助手'", "launchable-activity: name='com.kimi.tft.standalone.MainActivity'"]:
        require(expected in info,expected)
    require('application-debuggable' not in info and 'application-testOnly' not in info,'非正式包')
    permissions = re.findall(r"^uses-permission[^:]*: name='([^']+)'",info,re.M)
    require(sorted(permissions)==sorted('android.permission.'+x for x in PERMISSIONS),'未授权或缺失权限')
    tool('zipalign','-c','4',apk)
    return info.splitlines()[0]


def dex(apk):
    listing=tool('dexdump','-c',apk)
    require('ERROR' not in listing,'DEX 校验失败')
    listing=tool('dexdump',apk)
    descriptors=re.findall(r"Class descriptor\s+: '([^']+)'",listing)
    prefix='Lcom/kimi/tft/standalone/'
    require(all(x.startswith(prefix) for x in descriptors),'存在未分类代码')
    classes={x[len(prefix):-1].split('$')[0] for x in descriptors}
    require({'MainActivity','Studio','GuideService','Reader','Catalog','Policy'}<=classes, 'DEX 主类缺失')
    for name in 'getVersion closeOverlay copyText openOverlay syncData checkUpdate getDataStatus requestOverlayPermission requestNotificationPermission openFeedback openSolver'.split():
        require(re.search(r"name\s+: '"+name+r"'",listing), '缺少桥方法 '+name)
    return {'classCount':len(descriptors),'classes':sorted(classes)}


def audit(apk, root, old, expected_sha=None):
    checksum=sha(apk.read_bytes())
    if expected_sha:
        require(checksum==expected_sha.lower(),'发布摘要不一致')
    require(sha(old.read_bytes())==PREVIOUS,'升级基准包摘要不符')
    previous=identity(old,64,'3.0.0')
    current=identity(apk,65,'4.0.0')
    icon='res/drawable/kimi.xml'
    icons=re.findall(r"^application-icon-\d+:'([^']+)'",tool('aapt','dump','badging',apk),re.M)
    require(set(icons)=={icon},'应用图标不是独立版矢量资源')
    tree=tool('aapt','dump','xmltree',apk,icon)
    require('E: vector ' in tree and 'E: path ' in tree and 'android:pathData' in tree,'矢量图标内容不完整')
    manifest=tool('aapt','dump','xmltree',apk,'AndroidManifest.xml')
    require('GuideService' in manifest and manifest.count('E: service ')==1 and manifest.count('E: activity ')==1,'组件异常')
    require(not re.search(r'E: (receiver|provider|activity-alias) ',manifest),'多余组件')
    for attr in ['allowBackup','usesCleartextTraffic']:
        require(re.search(r'android:'+attr+r'\([^\n]+\)=\(type 0x12\)0x0\b',manifest),'未禁用 '+attr)
    require(re.search(r'android:exported\([^\n]+\)=\(type 0x12\)0x0\b',manifest.split('E: service ')[1]),'服务不应导出')
    subprocess.run(['node',Path(__file__).with_name('check.mjs'),root],check=True)
    actual={p.relative_to(root).as_posix():sha(p.read_bytes()) for p in root.rglob('*') if p.is_file()}
    expected=WEB|{r['path'] for r in json.loads((root/'manifest.json').read_bytes())['files']}
    require(set(actual)==expected,'正式静态根带额外文件或缺文件')
    entries={}
    with zipfile.ZipFile(apk) as archive:
        for info in archive.infolist():
            name=info.filename
            require(name not in entries and info.file_size<=64*1024*1024 and info.file_size>0,'重复、空白或异常大条目 '+name)
            data=archive.read(info)
            require(not data.startswith((b'PK\x03\x04',b'\x7fELF',b'\x1f\x8b')),'未授权嵌套文件 '+name)
            entries[name]=sha(data)
            if name.startswith('assets/'):
                require(actual.pop(name[7:],None)==entries[name], '静态资源差异 '+name)
            elif name not in NATIVE:
                require(re.fullmatch(r'META-INF/(?:MANIFEST\.MF|[A-Z0-9_-]{1,8}\.(?:SF|RSA|EC))',name),'未审条目 '+name)
            if not name.endswith(('.png','.SF','.RSA','.MF','.EC')):
                require(not re.search(rb'(?i)datatft|tactics\.tools|lolchess|tftactics|(?:^|[^a-z])pbe(?:[^a-z]|$)|BEGIN [A-Z ]*PRIVATE KEY|REVIEW_ONLY', data.replace(b'\x00',b'')), '旧源或敏感标记 '+name)
        require(not actual and NATIVE<=entries.keys(),'缺少包条目')
    result=dex(apk)
    require(sha(apk.read_bytes())==checksum,'验包时包体变化')
    print(json.dumps({'sha256':checksum,'pin':PIN,'old':previous,'new':current,'permissions':sorted(PERMISSIONS),'entryCount':len(entries),'inventory':entries,**result},ensure_ascii=False))


if __name__=='__main__':
    require(len(sys.argv) in (4,5),__doc__)
    audit(*(Path(x).resolve() for x in sys.argv[1:4]),*sys.argv[4:])
