#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# == 2 ]] || { printf '用法：bash release/build.sh HTTPS数据目录 新构建目录\n' >&2; exit 2; }
root=$(cd "$(dirname "$0")/.." && pwd -P)
endpoint=$1
state=/var/lib/tft-kimi
export ANDROID_SDK_ROOT=${ANDROID_SDK_ROOT:?请指定 Android SDK}
export SDK=$ANDROID_SDK_ROOT
bt=$SDK/build-tools/35.0.0
mkdir -- "$2"
work=$(cd "$2" && pwd -P)
cd "$root"
# 发布进程持排他锁；构建只在复制并核实同代数据时持共享锁。
(
  exec 8<"$state"
  flock -s -w 60 8
  target=$(readlink "$state/current") || { printf '当前没有通过来源校验的正式快照\n' >&2; exit 1; }
  [[ $target =~ ^release-([a-zA-Z0-9]{12})$ ]]
  evidence=$state/.stage-${BASH_REMATCH[1]}/bundle.evidence.json
  [[ -f $evidence && ! -L $evidence && ! -L $state/$target ]]
  cp -a -- "$state/$target" "$work/data"
  node server/verify.mjs "$work/data"
  node --input-type=module - "$work/data/manifest.json" "$evidence" <<'JS'
import { readFileSync } from 'node:fs';
import { hash } from './server/verify.mjs';
import assert from 'node:assert/strict';
const bytes=readFileSync(process.argv[2]), m=JSON.parse(bytes), e=JSON.parse(readFileSync(process.argv[3]));
assert.equal(e.manifestSha256,hash(bytes));
for(const k of ['generatedAt','channel','set','patch']) assert.equal(e[k],m[k]);
assert.equal(e.queue,1100);
assert.ok(e.cluster>0 && e.lookupRelease && Date.now()-Date.parse(e.generatedAt)<4*3600000);
assert.ok(e.inputs.every(i=>/^https:\/\/(api-hc|data|cdn)\.metatft\.com\//.test(i.url) && /^[a-f0-9]{64}$/.test(i.sha256)));
const lookup=e.inputs.filter(i=>i.url===`https://data.metatft.com/lookups/TFTSet${m.set}_latest_zh_cn.json`);
assert.equal(lookup.length,2);
assert.equal(lookup[0].sha256,lookup[1].sha256);
const images=new Set(e.inputs.filter(i=>i.url.startsWith('https://cdn.metatft.com/')).map(i=>i.sha256));
assert.ok(m.files.every(f=>f.path==='snapshot.json'||images.has(f.sha256)));
JS
)
# 签名只读取服务器上的受保护文件，不把口令放入命令行。
: "${KIMI_KEYSTORE:?}" "${KIMI_STORE_PASS_FILE:?}" "${KIMI_KEY_PASS_FILE:?}" "${KIMI_ALIAS:?}"
for f in "$KIMI_KEYSTORE" "$KIMI_STORE_PASS_FILE" "$KIMI_KEY_PASS_FILE"; do
  [[ -f $f && ! -L $f && $(stat -c %a "$f") =~ ^[46]00$ ]]
done
bash android/build.sh frontend/dist "$work/data" "$endpoint" "$work/aligned.apk"
"$bt/apksigner" sign --ks "$KIMI_KEYSTORE" --ks-key-alias "$KIMI_ALIAS" \
  --ks-pass "file:$KIMI_STORE_PASS_FILE" --key-pass "file:$KIMI_KEY_PASS_FILE" \
  --v2-signing-enabled true --v3-signing-enabled true --out "$work/signed.apk" "$work/aligned.apk"
node release/identity.mjs "$work/signed.apk"
