import type { BoardObject, Build, Comp, Option, Positioning } from 'types'

export const DETAIL_TABS = [
  { value: 'overview', label: '概览' },
  { value: 'guide', label: '攻略' },
  { value: 'heroes', label: '英雄' },
  { value: 'items', label: '出装' },
  { value: 'transition', label: '过渡' },
  { value: 'final', label: '变阵' },
] as const

export function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function hasPosition(value: unknown): value is number {
  return finiteNumber(value) && Number.isInteger(value) && value >= 1 && value <= 28
}

export type OrdinalBuild = Build & { unitOrdinal?: number }
export type OrdinalPosition = Positioning & { unitOrdinal?: number }

/** 匹配同名单位的独立副本；旧快照按该单位在数组中的出现顺序读取。 */
export function buildForUnit(builds: OrdinalBuild[], unit: string, ordinal: number, occurrence: number): OrdinalBuild | undefined {
  return builds.find(build => build.unit === unit && build.unitOrdinal === ordinal)
    ?? builds.filter(build => build.unit === unit && build.unitOrdinal == null)[occurrence]
}

export function rosterEntries(units: string[], builds: OrdinalBuild[] = [], positioning: OrdinalPosition[] = [], instances?: Comp['unitInstances']) {
  const seen = new Map<string, number>()
  return units.map((unit, ordinal) => {
    const occurrence = seen.get(unit) ?? 0
    seen.set(unit, occurrence + 1)
    const position = positioning.find(entry => entry.unit === unit && entry.unitOrdinal === ordinal)
      ?? positioning.filter(entry => entry.unit === unit && entry.unitOrdinal == null)[occurrence]
    const instance = instances?.find(entry => entry.unit === unit && entry.unitOrdinal === ordinal)
    return { unit, ordinal, occurrence, build: buildForUnit(builds, unit, ordinal, occurrence), position, instance }
  })
}

export function starTier(value?: number): 1 | 2 | 3 | 4 | undefined {
  return value === 1 || value === 2 || value === 3 || value === 4 ? value : undefined
}

export function optionUnits(option: Option): string[] {
  return (option.unit_list ?? '').split('&').map(unit => unit.trim()).filter(Boolean)
}

export function optionGroups(options: Record<string, Option[]> = {}) {
  return Object.entries(options).map(([level, entries]) => ({
    level,
    // 真零与缺统计都保留；只过滤缺失队伍的条目，绝不拿默认4.5补排名。
    entries: entries.filter(entry => optionUnits(entry).length > 0),
  })).filter(group => group.entries.length > 0).sort((a, b) => Number(a.level) - Number(b.level))
}

export function sourceHref(value?: string | null): string | undefined {
  if (!value) return undefined
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : undefined }
  catch { return undefined }
}

const BOARD_OBJECT_ISSUE_LABELS: Record<string, string> = {
  'unknown-board-entity': '未知棋盘对象',
  'object-metadata-ambiguous': '对象元数据歧义',
  'object-metadata-missing-or-inexact': '对象元数据缺失或不精确',
  'object-icon-missing': '对象图标缺失',
  'object-position-missing-or-invalid': '对象站位缺失或非法',
  'object-hero-cell-conflict': '与英雄同格冲突',
  'object-object-cell-conflict': '与其他对象同格冲突',
}

/** 未知 code 保留原文，不吞掉后端诊断。 */
export function boardObjectIssueLabel(code: string): string {
  return BOARD_OBJECT_ISSUE_LABELS[code] ?? code
}

/** undefined 是未知，不是 true；只有显式 true 才算完整。 */
export function boardObjectsState(complete?: boolean): 'complete' | 'partial' | 'unknown' {
  if (complete === true) return 'complete'
  if (complete === false) return 'partial'
  return 'unknown'
}

export function boardObjectsStateLabel(complete?: boolean): string {
  const state = boardObjectsState(complete)
  return state === 'complete' ? '对象完整' : state === 'partial' ? '对象不完整' : '对象完整性未知'
}

/** 只按公共底边位置取对象；位置缺失/非法对象不进入格子，改由明细列出。 */
export function objectsAtPosition(objects: BoardObject[] | undefined, position: number): BoardObject[] {
  return (objects ?? []).filter(object => hasPosition(object.position) && object.position === position)
}

/** 后端已归一，这里只做 1..28 -> 屏幕行/列，不二次翻转。 */
export function boardObjectPositionText(object: BoardObject): string {
  if (!hasPosition(object.position)) return '站位缺失'
  const row = Math.floor((object.position - 1) / 7)
  const col = (object.position - 1) % 7
  return `来源站位 ${object.position} · 源底边第${row + 1}行第${col + 1}列`
}
