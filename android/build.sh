#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C.UTF-8
[[ $# == 4 ]] || { printf 'Usage: SDK=... bash android/build.sh frontend/dist data-dir https://host/path/ output.apk\n' >&2; exit 2; }
root=$(cd "$(dirname "$0")" && pwd)
bt="${SDK:?Android SDK required}/build-tools/35.0.0"
jar="$SDK/platforms/android-34/android.jar"
[[ ! -e $4 && ! -L $4 && -d $(dirname "$4") && -f $jar && -x $bt/d8 ]]
work=$(mktemp -d "$(dirname "$4")/.kimi-build.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work"/{assets,classes,dex}
python3 - "$1" "$2" "$3" "$work/assets" <<'PY'
import json, pathlib, re, shutil, sys
from urllib.parse import urlsplit
web, bundle, url, assets = sys.argv[1:]
u = urlsplit(url)
if not (u.scheme == 'https' and u.hostname and not u.username and not u.password and not u.query and not u.fragment and re.fullmatch(r'https://[A-Za-z0-9.:-]+/([A-Za-z0-9_-]+/)*', url)):
    raise SystemExit('HTTPS data directory with trailing slash required')
assets, web, bundle = map(pathlib.Path, (assets, web, bundle))
for name in ['index.html','overlay.html']:
    if not (web/name).is_file(): raise SystemExit('Missing '+name)
for path in web.rglob('*'):
    if path.is_symlink() or path.name.startswith('.') or path.suffix in ('.map','.apk'):
        raise SystemExit('Unexpected web artifact')
shutil.copytree(web, assets/'www')
(assets/'endpoint.txt').write_text(url)
manifest = json.loads((bundle/'manifest.json').read_bytes())
for name in ['manifest.json']+[f['path'] for f in manifest['files']]:
    if not re.fullmatch(r'(?:manifest\.json|snapshot\.json|icons/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+)',name) or '..' in name:
        raise SystemExit('Unexpected data member')
    src = bundle/name
    if not src.is_file() or src.resolve() != bundle.resolve()/name: raise SystemExit('Invalid data member')
    dest = assets/'data'/name
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)
PY
node "$root/../server/verify.mjs" "$2"
node "$root/../server/verify.mjs" "$work/assets/data"
"$bt/aapt2" compile --dir "$root/res" -o "$work/res.zip"
"$bt/aapt2" link -o "$work/base.apk" -I "$jar" --manifest "$root/AndroidManifest.xml" -R "$work/res.zip" --auto-add-overlay -A "$work/assets"
javac -encoding UTF-8 --release 8 -classpath "$jar" -d "$work/classes" "$root"/src/com/kimi/tft/*.java
"$bt/d8" --min-api 26 --lib "$jar" --output "$work/dex" "$work"/classes/com/kimi/tft/*.class
python3 - "$work" <<'PY'
from pathlib import Path
from zipfile import ZipFile
import sys
w = Path(sys.argv[1])
with ZipFile(w/'base.apk', 'a') as apk:
    for f in (w/'dex').glob('*.dex'): apk.write(f,f.name)
    if 'classes.dex' not in apk.namelist(): raise SystemExit('Missing dex')
    for f in (w/'assets').rglob('*'):
        if f.is_file() and apk.read(str(f.relative_to(w))) != f.read_bytes(): raise SystemExit('Asset mismatch')
PY
"$bt/zipalign" 4 "$work/base.apk" "$work/aligned.apk"
"$bt/zipalign" -c 4 "$work/aligned.apk"
ln "$work/aligned.apk" "$4"
