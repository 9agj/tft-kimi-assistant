export function seasonPatch(value: unknown): boolean
export function liveSource(value: unknown, patch: unknown): boolean
export function cleanIdentity(value: unknown, patch?: string | null): boolean
export function publicGroup(value: unknown): boolean
export function currentPatch(value: unknown): boolean
export function feedConflict(value: unknown): 'SOURCE_PBE' | 'PATCH_CONFLICT' | null
