#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C.UTF-8
if [[ -n ${JAVA_HOME:-} ]]; then export PATH="$JAVA_HOME/bin:$PATH"; fi
base=$(cd "$(dirname "$0")" && pwd)
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:?请指定安卓工具目录}}
bt="$sdk/build-tools/35.0.0"
platform="$sdk/platforms/android-34/android.jar"
work=$(mktemp -d "$base/test/build.XXXXXXXX")
trap 'python3 -c "import shutil,sys;shutil.rmtree(sys.argv[1])" "$work"' EXIT
mkdir "$work/classes" "$work/dex" "$work/tests"
javac --release 8 -encoding UTF-8 -d "$work/tests" "$base/src/Rules.java" "$base/src/Cache.java" "$base/test/RulesTest.java"
java -ea -cp "$work/tests" com.kimi.tft.standalone.RulesTest "$work"
javac --release 8 -encoding UTF-8 -classpath "$platform" -d "$work/classes" "$base"/src/*.java
"$bt/aapt2" compile --dir "$base/res" -o "$work/res.zip"
assets=()
if [[ ${1:-} != --check ]]; then
    [[ $# == 2 && ! -e $2 ]] || { printf '需要静态目录及尚不存在的未签名输出路径\n' >&2; exit 2; }
    node "$base/../qa/check.mjs" "$1"
    for f in index.html overlay.html app.js guide/overlay.js manifest.json snapshot.json; do test -s "$1/$f"; done
    assets=(-A "$1")
fi
"$bt/aapt2" link -I "$platform" --manifest "$base/AndroidManifest.xml" -o "$work/base.apk" "$work/res.zip" "${assets[@]}"
"$bt/d8" --release --min-api 26 --lib "$platform" --output "$work/dex" "$work"/classes/com/kimi/tft/standalone/*.class
python3 - "$work" <<'PYCODE'
import sys,zipfile,pathlib
root=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(root/'base.apk','a') as archive:
    for dex in (root/'dex').glob('*.dex'): archive.write(dex,dex.name)
PYCODE
"$bt/zipalign" -p 4 "$work/base.apk" "$work/aligned.apk"
"$bt/zipalign" -c 4 "$work/aligned.apk"
"$bt/aapt2" dump badging "$work/aligned.apk" | python3 -c 'import sys;print("\n".join(sys.stdin.read().splitlines()[:4]))'
if [[ $1 != --check ]]; then cp -n "$work/aligned.apk" "$2"; fi
