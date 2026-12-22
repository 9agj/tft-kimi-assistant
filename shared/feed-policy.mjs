// 仅作额外拒绝条件，不能据此授予正式资格或补写子版本。
export const currentPatch = value => value === '19.2' || value === '19.2b'

// 公开榜单只验证本源的活动版本，不能据此给正式整包授予资格。
export const seasonPatch = value => typeof value === 'string' && /^19\.[1-9]\d?[a-z]?$/.test(value)

export function liveSource(value, patch) {
  if (!seasonPatch(patch)) return false
  return cleanIdentity(value, patch)
}

export function cleanIdentity(value, patch = null) {
  const base = patch?.replace(/[a-z]$/, '')
  const stack = [value]
  while (stack.length) {
    const node = stack.pop()
    if (!node || typeof node !== 'object') continue
    for (const [key, item] of Object.entries(node)) {
      if (typeof item === 'string' && /_latest|(?:^|[^a-z0-9])pbe(?:$|[^a-z0-9])/i.test(item)) return false
      if (/^(?:is_?pbe|pbe|archived|isArchived|isTestServer)$/i.test(key) && item !== false) return false
      if (['set', 'season', 'tft_set', 'tier_list_set'].includes(key) && ![19, '19', 'S19', 'TFTSet19'].includes(item)) return false
      if (['queue', 'queue_id'].includes(key) && ![1100, '1100', 'RANKED_TFT', 'ranked'].includes(item)) return false
      if (['patch', 'currentPatch'].includes(key) && (!seasonPatch(item) || item !== patch)
        && !(item === base && node.b_patch_version && base + node.b_patch_version === patch)) return false
      if (key === 'b_patch_version' && item && base + item !== patch) return false
      if (key === 'version' && /^\d+\.\d+[a-z]?$/.test(String(item)) && item !== patch) return false
      if (item && typeof item === 'object') stack.push(item)
    }
  }
  return true
}

export function publicGroup(group) {
  if (!group || !liveSource(group, group.patch) || !Array.isArray(group.entries) || !group.entries.length || group.entries.length > 200) return false
  if (group.source === 'opgg') {
    if (group.kind === 'recommended') return typeof group.revision === 'string' && group.revision.startsWith(group.patch + '-')
      && group.entries.every(row => /^opgg_19_recommended_[1-9]\d*$/.test(row?.id) && !row.stats)
    return group.kind === 'stats' && group.entries.every(row => /^opgg_19_stats_[a-f0-9]{32}$/.test(row?.id) && row.stats)
  }
  return group.source === 'metatft' || group.source === 'datatft'
}

const feedIdentity = new Set(['patch', 'release', 'seededFrom', 'queue', 'queue_id', 'channel', 'compId', 'version', 'currentPatch', 'set', 'tft_set', 'season', 'url', 'environment', 'server', 'image', 'imageUrl', 'sourceUrl', 'id', 'apiName'])
export function feedConflict(value) {
  const pending = [[value, false]]
  while (pending.length) {
    const [node, requestIdentity] = pending.pop()
    if (!node || typeof node !== 'object') continue
    for (const [key, item] of Object.entries(node)) {
      if (/^(?:is_?pbe|pbe|isTestServer)$/i.test(key) && item !== false) return 'SOURCE_PBE'
      if (typeof item === 'string' && feedIdentity.has(key)
        && /_latest|(?:^|[^a-z0-9])pbe(?:$|[^a-z0-9])/i.test(item)) return 'SOURCE_PBE'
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
