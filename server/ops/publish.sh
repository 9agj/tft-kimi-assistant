#!/usr/bin/env bash
# 仅轮换本脚本发布的目录，失败原因由 journal 保存。
set -euo pipefail
umask 027
root=${KIMI_DATA_DIR:?set an absolute state directory}
[[ $root == /* && $root != / && -d $root && -O $root && ! -L $root ]] || exit 64
server=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
cd -- "$root"
exec 9<.
flock -n 9 || { printf 'busy\n' >&2; exit 75; }
phase=preflight
trap 'rc=$?; printf "phase=%s status=%d elapsed_s=%d\n" "$phase" "$rc" "$SECONDS" >&2' EXIT

release() {
  [[ $1 =~ ^release-[a-zA-Z0-9]{12}$ && -d $1 && ! -L $1 ]]
}
old=none
if [[ -L current ]]; then
  old=$(readlink current)
  release "$old" || exit 65
elif [[ -e current ]]; then
  exit 65
fi
free_mib=$(df -Pm . | awk 'END {print $4}')
mem_mib=$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
printf 'previous=%s free_mib=%s available_mem_mib=%s\n' "$old" "$free_mib" "$mem_mib"
case ${1:-} in
  refresh)
    [[ $# == 1 ]] || exit 64
    ((free_mib >= 1024 && mem_mib >= 512)) || exit 73
    ;;
  rollback)
    [[ $# == 2 ]] && release "$2" || exit 64
    ;;
  *) exit 64 ;;
esac
work=$(mktemp -d .stage-XXXXXXXXXXXX)
finish() {
  local rc=$?
  printf 'phase=%s status=%d elapsed_s=%d\n' "$phase" "$rc" "$SECONDS" >&2
  if [[ -f $work/managed && ! -L $work/managed ]]; then
    # 切换完成后收到信号也不能误删当前版本。
    if [[ $(readlink current || :) == "$target" ]]; then return; fi
    if [[ ! -d $work/bundle ]] && release "$target"; then rm -rf -- "$target"; fi
  fi
  rm -rf -- "$work"
}
trap finish EXIT
if [[ $1 == refresh ]]; then
  phase=scrape
  candidate=$root/$work/bundle
  target=release-${work#.stage-}
  [[ ! -e $target && ! -L $target ]] || exit 65
  node "$server/scrape.mjs" --out "$candidate"
else
  candidate=$root/$2
  target=$2
fi
phase=verify
[[ -d $candidate && ! -L $candidate ]]
node "$server/verify.mjs" "$candidate"
if [[ $1 == refresh ]]; then
  phase=prepare
  # The HTTP identity can traverse only completed bundles, never staging.
  chmod -R u=rwX,g=rX,o= "$candidate"
  printf '%s\n' "$target" >"$work/managed"
  mv -T -- "$candidate" "$target"
fi
phase=switch
ln -s -- "$target" "$work/next"
printf 'selected=%s\n' "$target"
# Same filesystem: a reader sees the old link or the verified new link.
mv -Tf -- "$work/next" current
if [[ $1 == refresh ]]; then
  phase=retention
  keep=10
  if [[ $old == none ]]; then keep=11; fi
  while read -r stamp marker; do
    [[ $marker =~ ^\./\.stage-([a-zA-Z0-9]{12})/managed$ ]] || continue
    name=release-${BASH_REMATCH[1]}
    [[ $name != "$target" && $name != "$old" && $(<"$marker") == "$name" ]] || continue
    release "$name" || continue
    if ((keep > 0)); then keep=$((keep-1)); continue; fi
    rm -rf -- "$name" "${marker%/managed}" || printf 'retention_failed=%s\n' "$name" >&2
  done < <(find . -mindepth 2 -maxdepth 2 -type f -path './.stage-*/managed' -printf '%T@ %p\n' | sort -nr)
fi
