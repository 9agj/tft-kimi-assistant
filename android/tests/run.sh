#!/usr/bin/env bash
# Test on the host JVM. android-all is used only for the runtime org.json implementation.
set -euo pipefail
export LC_ALL=C.UTF-8
root=$(cd "$(dirname "$0")/.." && pwd)
[[ $# == 1 ]] || { printf 'Usage: SDK=... ANDROID_ALL=... bash android/tests/run.sh verified-bundle\n' >&2; exit 2; }
[[ -f ${ANDROID_ALL:?org.robolectric:android-all:14-robolectric-10818077 required} ]]
work=$(mktemp -d "${TMPDIR:-.}/native-jvm.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
node "$root/../server/verify.mjs" "$1"
javac --release 8 -encoding UTF-8 -classpath "${SDK:?SDK required}/platforms/android-34/android.jar" -d "$work" "$root"/src/com/kimi/tft/*.java "$root"/tests/*.java
java -cp "$work:$ANDROID_ALL" com.kimi.tft.NativeChecks "$1"
