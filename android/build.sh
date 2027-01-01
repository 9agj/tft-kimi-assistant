#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C.UTF-8
base=$(cd "$(dirname "$0")" && pwd)
if [[ -n ${JAVA_HOME:-} ]]; then export PATH="$JAVA_HOME/bin:$PATH"; fi
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:?ANDROID_HOME required}}
tools="$sdk/build-tools/35.0.0"
api="$sdk/platforms/android-34/android.jar"
work=$(mktemp -d "$base/test/work.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/bytecode" "$work/dex" "$work/tests"
javac --release 8 -encoding UTF-8 -d "$work/tests" "$base/src/Policy.java" "$base/test/PolicyTest.java"
java -ea -cp "$work/tests" com.kimi.tft.standalone.PolicyTest "$work"
if [[ -n ${JSON_JAR:-} ]]; then
    javac --release 8 -encoding UTF-8 -cp "$work/tests:$JSON_JAR" -d "$work/tests" "$base/src/Catalog.java" "$base/test/CatalogTest.java"
    java -ea -cp "$work/tests:$JSON_JAR" com.kimi.tft.standalone.CatalogTest "$work" "${1:-}"
fi
javac --release 8 -encoding UTF-8 -cp "$api" -d "$work/bytecode" "$base"/src/*.java
"$tools/d8" --lib "$api" --min-api 26 --release --output "$work/dex" "$work"/bytecode/com/kimi/tft/standalone/*.class
assets=()
if [[ ${1:-} != --check ]]; then
    [[ $# == 2 && ! -e $2 && ! -e $1/REVIEW_ONLY ]] || { printf '需要正式静态根及全新输出路径\n' >&2; exit 2; }
    python3 - "$1" <<'PY'
from pathlib import Path
import hashlib, json, sys
root=Path(sys.argv[1]); doc=json.loads((root/'manifest.json').read_bytes())
if doc['schema']!=5: raise SystemExit('required schema 5')
allowed={'index.html','index.js','index.css','overlay.html','overlay.js','overlay.css','manifest.json','pinyin-license.txt'}
for item in doc['files']:
    path=item['path']
    if path in allowed or path not in ('snapshot.json','icons/'+item['sha256']+'.png'): raise SystemExit('invalid resource')
    allowed.add(path)
    blob=(root/path).read_bytes()
    if len(blob)!=item['size'] or hashlib.sha256(blob).hexdigest()!=item['sha256']: raise SystemExit('digest mismatch')
if 'snapshot.json' not in allowed or any(f.is_symlink() for f in root.rglob('*')) or allowed!={f.relative_to(root).as_posix() for f in root.rglob('*') if f.is_file()}:
    raise SystemExit('unexpected asset list')
PY
    assets=(-A "$1")
fi
"$tools/aapt2" compile --dir "$base/res" -o "$work/icons.zip"
"$tools/aapt2" link --manifest "$base/AndroidManifest.xml" -I "$api" -o "$work/app.apk" "${assets[@]}" "$work/icons.zip"
python3 - "$work" <<'PY'
import pathlib,sys,zipfile
root=pathlib.Path(sys.argv[1]); dex=root/'dex/classes.dex'
with zipfile.ZipFile(root/'app.apk','a') as apk: apk.write(dex,dex.name)
PY
"$tools/zipalign" -p 4 "$work/app.apk" "$work/ready.apk"
"$tools/zipalign" -c 4 "$work/ready.apk"
"$tools/aapt2" dump badging "$work/ready.apk" | python3 -c 'import sys; print(*sys.stdin.read().splitlines()[:4],sep="\n")'
if [[ $1 != --check ]]; then cp -n "$work/ready.apk" "$2"; fi
