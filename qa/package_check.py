"""python3 -B qa/package_check.py 正式包.apk 静态根 构建工具目录；仅从包中读取。"""
import hashlib
import re
import subprocess
import sys
import zipfile
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def main(apk, root, tools):
    require(apk.is_file() and root.is_dir(), '缺正式包或静态根')
    subprocess.run(['node', Path(__file__).with_name('check.mjs'), root], check=True)
    expected = {'assets/' + f.relative_to(root).as_posix(): digest(f.read_bytes())
                for f in root.rglob('*') if f.is_file()}
    require({'assets/index.html','assets/overlay.html','assets/guide/solver.js'} <= expected.keys(), '静态根不完整')
    start = digest(apk.read_bytes())
    print('包摘要', start)
    def run(tool, *args):
        return subprocess.check_output([tools/tool, *args, apk], text=True, timeout=90)
    result = run('apksigner','verify','--verbose','--print-certs')
    fingerprints = re.findall(r'^Signer #\d+ certificate SHA-256 digest: (\w+)$', result, re.M)
    require(fingerprints == ['dafdc81c04220790e0850bc4e037c4284a25636a44d344d4dabf29f648d12f76'], '独立版证书不符')
    require('Verified using v2 scheme (APK Signature Scheme v2): true' in result, '缺二代签名')
    run('zipalign','-c','4')
    info = run('aapt','dump','badging')
    require("package: name='com.kimi.tft.standalone' versionCode='64' versionName='3.0.0'" in info, '独立版版本不符')
    require('application-debuggable' not in info and "application-label:'基米助手'" in info, '调试包或应用名异常')
    print('证书', fingerprints[0], info.splitlines()[0])
    with zipfile.ZipFile(apk) as archive:
        names = archive.namelist()
        require(len(names)==len(set(names)) and {'classes.dex','resources.arsc','AndroidManifest.xml'} <= set(names), '重复或缺包条目')
        for name in names:
            blob = archive.read(name)
            require(not name.startswith('/') and '..' not in name.split('/') and '\\' not in name, '异常路径')
            require(not blob.startswith((b'PK\x03\x04', b'\x7fELF', b'\x1f\x8b')), '未核嵌套或原生文件 '+name)
            if name.startswith('assets/'):
                require(expected.pop(name, None)==digest(blob), '资产不符 '+name)
            else:
                require(name in {'classes.dex','resources.arsc','AndroidManifest.xml'} or name.startswith(('res/','META-INF/')), '未分类 '+name)
            if not name.endswith(('.png','.RSA','.SF','.MF')):
                raw = (name.encode()+b'\n'+blob).replace(b'\0',b'')
                require(not re.search(rb'(?i)datatft|tactics\.tools|lolchess|tftactics|(?:^|[^a-z])pbe(?:[^a-z]|$)|BEGIN [A-Z ]*PRIVATE KEY',raw), '旧源、测试服或敏感条目 '+name)
        require(not expected, '缺少静态资源')
        print('全包已比对条目',len(names))
    require(start==digest(apk.read_bytes()), '验包期间包体变化')


if __name__ == '__main__':
    require(len(sys.argv)==4, __doc__)
    main(*(Path(arg).resolve() for arg in sys.argv[1:]))
