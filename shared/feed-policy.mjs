// 仅作额外拒绝条件，不能据此授予正式资格或补写子版本。
export const currentPatch = value => value === '19.2' || value === '19.2b'

const feedIdentity = new Set(['patch', 'release', 'seededFrom', 'queue', 'queue_id', 'channel', 'compId', 'version', 'currentPatch', 'set', 'tft_set', 'season', 'url'])
export function feedConflict(value) {
  const pending = [[value, false]]
  while (pending.length) {
    const [node, requestIdentity] = pending.pop()
    if (!node || typeof node !== 'object') continue
    for (const [key, item] of Object.entries(node)) {
      if (feedIdentity.has(key) && typeof item === 'string'
        && /_latest|(?:^|[\s./_?&=-])pbe(?:$|[\s./_?&=-])/i.test(item)) return 'SOURCE_PBE'
      if ((key === 'patch' || key === 'currentPatch') && !currentPatch(item)
        && !(requestIdentity && key === 'patch' && item === 'current')) return 'PATCH_CONFLICT'
      if (key === 'patchInfo' && item && ((item.base != null && item.base !== '19.2')
        || (item.sub != null && item.sub !== 'b'))) return 'PATCH_CONFLICT'
      if (key === 'b_patch_version' && item != null && item !== '' && item !== 'b') return 'PATCH_CONFLICT'
      if ((key === 'version' || key === 'release' || key === 'seededFrom') && typeof item === 'string'
        && /^(?:rls-)?19\./.test(item) && !/^(?:rls-)?19\.2b?(?:\.|$)/.test(item)) return 'PATCH_CONFLICT'
      if (item && typeof item === 'object') pending.push([item, key === 'identity'])
    }
  }
  return null
}
