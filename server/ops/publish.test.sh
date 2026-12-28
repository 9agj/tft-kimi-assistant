#!/usr/bin/env bash
# Offline orchestration test only. Explicit scratch parent; never reuse a data root.
set -euo pipefail
unset KIMI_DATA_DIR
scratch=${1:?pass an absolute scratch parent}
[[ $scratch == /* && -d $scratch ]]
lab=$(mktemp -d "$scratch/ops-XXXXXXXX")
printf 'lab=%s\n' "$lab"
mkdir "$lab/ops" "$lab/state" "$lab/bin"
cp "$(dirname "$0")/publish.sh" "$lab/ops/"
cd "$lab"
export KIMI_DATA_DIR=$lab/state
cat >scrape.mjs <<'JS'
import {mkdirSync,writeFileSync} from 'node:fs';
const [option,out]=process.argv.slice(2);
if(option!=='--out'||!out.startsWith(process.cwd()+'/.stage-')) process.exit(80);
mkdirSync(out);
writeFileSync(out+'/payload',process.env.MODE);
if(process.env.MODE==='offline') process.exit(81);
JS
cat >verify.mjs <<'JS'
import {readFileSync} from 'node:fs';
if(!['A','B'].includes(readFileSync(process.argv[2]+'/payload','utf8'))) process.exit(82);
JS
run() { bash ops/publish.sh "$@"; }
expect() {
  local status=$1 rc=0
  shift
  run "$@" || rc=$?
  [[ $rc == "$status" ]]
}
MODE=offline expect 81 refresh
[[ ! -L state/current ]]
MODE=A run refresh
first=$(readlink state/current)
MODE=offline expect 81 refresh
MODE=pbe expect 82 refresh
expect 64 rollback ../outside
( exec 8<state; flock -n 8; MODE=B expect 75 refresh )
printf '#!/bin/sh\nprintf "free\\n0 0 0 10\\n"\n' >bin/df
chmod +x bin/df
PATH="$lab/bin:$PATH" MODE=B expect 73 refresh
[[ $(readlink state/current) == "$first" && $(<state/current/payload) == A ]]
mkdir fault
printf '#!/bin/bash\n[[ ${!#} == current ]] && exit 83\nexec /usr/bin/mv "$@"\n' >fault/mv
chmod +x fault/mv
PATH="$lab/fault:$PATH" MODE=B expect 83 refresh
[[ $(readlink state/current) == "$first" && $(<state/current/payload) == A ]]
MODE=B run refresh
second=$(readlink state/current)
[[ $first != "$second" && $(<state/current/payload) == B ]]
run rollback "$first"
[[ $(readlink state/current) == "$first" && $(<state/current/payload) == A ]]
printf 'corrupt' >"state/$second/payload"
expect 82 rollback "$second"
[[ $(readlink state/current) == "$first" && $(<state/current/payload) == A ]]
mkdir state/release-UNMANAGED000
for i in {1..14}; do MODE=B run refresh; done
[[ -d state/release-UNMANAGED000 && -f state/current/payload ]]
[[ $(ls -d state/release-* | wc -l) == 13 ]]
[[ $(ls -d state/.stage-* | wc -l) == 12 ]]
printf 'PASS: offline, rejection, lock, space, switch, rollback, corrupt target, retention\n'
