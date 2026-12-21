#!/usr/bin/env bash
set -euo pipefail
export LC_ALL=C.UTF-8
ROOT=${KIMI_ROOT:-/opt/tft-kimi}
SDK=${SDK:-/root/android-sdk}
BT="$SDK/build-tools/35.0.0"
JAR="$SDK/platforms/android-34/android.jar"
SRC="$ROOT/android"
ASSETS=${ASSETS_ROOT:-$SRC/assets}
WORK_BASE=${WORK_ROOT:-$ROOT/build}
OUT=${OUT_ROOT:-$ROOT/out}
KS="$ROOT/signing/kimi.jks"
fail() { printf 'Build failed: %s\n' "$1" >&2; exit 1; }

# T29 P2：在读取签名素材、创建构建输出、aapt/签名之前，先验证实际 ASSETS_ROOT 的正式资格。
# 复用 tools/verify_snapshot_readonly.mjs（assets 布局：api/manifest.json 与真实 api 成员）。
[ -d "$ASSETS" ] || fail "资源目录缺失：$ASSETS"
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" >/dev/null 2>&1 && pwd -P) || fail "无法解析构建脚本目录"
TOOLS_DIR=$(cd -- "$SCRIPT_DIR/../tools" >/dev/null 2>&1 && pwd -P) || fail "找不到 tools 目录：$SCRIPT_DIR/../tools"
[ -f "$TOOLS_DIR/verify_snapshot_readonly.mjs" ] || fail "缺少资格校验工具：$TOOLS_DIR/verify_snapshot_readonly.mjs"
NODE_BIN=${NODE:-node}
command -v "$NODE_BIN" >/dev/null 2>&1 || fail "缺少 node，无法执行 ASSETS 资格校验"
"$NODE_BIN" "$TOOLS_DIR/verify_snapshot_readonly.mjs" --assets "$ASSETS" || fail "ASSETS_ROOT 资格校验未通过：$ASSETS"

# 公钥证书摘要可公开；私钥与口令始终留在既有受保护目录。
EXPECTED_CERT=${KIMI_EXPECTED_CERT_SHA256:-5a5e99f2f6b7c2d273f2507cea33380ef41675f8ff45a9cc135afb27757ffd0d}
ENVF=${KIMI_SIGNING_ENV:-$ROOT/signing/signing.env}
if [ -f "$ENVF" ]; then
  set -a
  . "$ENVF"
  set +a
fi
[ -n "${KIMI_STORE_PASS:-}" ] || fail "缺少签名口令，使用既有 $ENVF 或环境变量"
[ -f "$KS" ] || fail "既有签名库缺失：$KS"
[ -f "$JAR" ] || fail "Android API 34 缺失：$JAR"
CLOUD_URL=${KIMI_CLOUD_URL:?请显式传入已确认的生产云地址 KIMI_CLOUD_URL}
case "$CLOUD_URL" in */) ;; *) CLOUD_URL="$CLOUD_URL/" ;; esac
VERSION=$(python3 - "$SRC/AndroidManifest.xml" <<'PY'
import re, sys, xml.etree.ElementTree as ET
r=ET.parse(sys.argv[1]).getroot();v=r.attrib['{http://schemas.android.com/apk/res/android}versionName']
if not re.fullmatch(r'\d+\.\d+\.\d+',v):raise SystemExit('Invalid versionName')
print(v)
PY
)
mkdir -p "$WORK_BASE" "$OUT"
WORK=$(mktemp -d "$WORK_BASE/android-v$VERSION-XXXXXXXX")
APK="$OUT/tft基米助手-v$VERSION.apk"
[ ! -e "$APK" ] && [ ! -e "$APK.idsig" ] || fail "保留已有输出，请指定新 OUT_ROOT：$APK"
mkdir -p "$WORK/compiled" "$WORK/gen" "$WORK/classes" "$WORK/dex"
printf 'Android resources: %s\n' "$WORK"
"$BT/aapt2" compile --dir "$SRC/res" -o "$WORK/compiled/res.zip"
"$BT/aapt2" link -o "$WORK/base.apk" -I "$JAR" --manifest "$SRC/AndroidManifest.xml" -R "$WORK/compiled/res.zip" --java "$WORK/gen" -A "$ASSETS" --auto-add-overlay
python3 - "$CLOUD_URL" "$WORK/gen" "$SRC/src" "$WORK/sources.txt" <<'PY'
import json,pathlib,sys,urllib.parse
url=sys.argv[1];parsed=urllib.parse.urlsplit(url)
if parsed.scheme!='https' or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:raise SystemExit('Expected an HTTPS cloud base URL')
gen=pathlib.Path(sys.argv[2]);(gen/'com/kimi/tft').mkdir(parents=True,exist_ok=True)
(gen/'com/kimi/tft/CloudConfig.java').write_text('package com.kimi.tft;\nfinal class CloudConfig {\n    static final String BASE = '+json.dumps(url)+';\n    private CloudConfig() {}\n}\n')
paths=sorted(pathlib.Path(sys.argv[3]).rglob('*.java'))+sorted(gen.rglob('*.java'))
# javac 参数文件需要保留路径原文，不能把中文转成 JSON 的 Unicode 转义。
pathlib.Path(sys.argv[4]).write_text(''.join(json.dumps(str(p),ensure_ascii=False)+'\n' for p in paths),encoding='utf-8')
PY
printf 'Java and dex\n'
javac -encoding UTF-8 --release 8 -nowarn -classpath "$JAR" -d "$WORK/classes" @"$WORK/sources.txt"
python3 - "$BT/d8" "$JAR" "$WORK/classes" "$WORK/dex" "$WORK/classes.json" <<'PY'
import json,pathlib,subprocess,sys
files=[str(p) for p in sorted(pathlib.Path(sys.argv[3]).rglob('*.class'))]
pathlib.Path(sys.argv[5]).write_text(json.dumps(files,ensure_ascii=False,indent=2))
# D8的@file不按javac的引号规则解码；argv数组直接保留空格和路径字符。
subprocess.run([sys.argv[1],'--release','--min-api','26','--lib',sys.argv[2],'--output',sys.argv[4],*files],check=True)
PY
cp "$WORK/base.apk" "$WORK/unsigned.apk"
pushd "$WORK/dex" >/dev/null
zip -q -X "$WORK/unsigned.apk" classes.dex
popd >/dev/null
"$BT/zipalign" -p 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"
"$BT/apksigner" sign --ks "$KS" --ks-key-alias kimi --ks-pass env:KIMI_STORE_PASS --key-pass env:KIMI_STORE_PASS --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true --out "$WORK/signed.apk" "$WORK/aligned.apk"
"$BT/apksigner" verify --print-certs "$WORK/signed.apk" > "$WORK/signature.txt"
python3 - "$WORK/signature.txt" "$EXPECTED_CERT" <<'PY'
import pathlib,re,sys
text=pathlib.Path(sys.argv[1]).read_text();certs=re.findall(r'^Signer #\d+ certificate SHA-256 digest: ([0-9a-f]+)$',text,re.M)
if certs != [sys.argv[2]]:raise SystemExit('Signing certificate mismatch')
print('Verified certificate SHA-256: '+certs[0])
PY
"$BT/aapt2" dump badging "$WORK/signed.apk" > "$WORK/badging.txt"
# 同一文件系统硬链接以原子且无覆盖方式公布；跨盘请把WORK_ROOT设在OUT_ROOT所在盘。
ln "$WORK/signed.apk" "$APK"
printf 'Version=%s\nWork=%s\nAPK=%s\n' "$VERSION" "$WORK" "$APK"
sha256sum "$APK"
ls -lh "$APK"
