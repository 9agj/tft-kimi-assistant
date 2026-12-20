import type { LookupsUnit } from 'types'

type GrowthPairs = Record<string, number[][]>
export type CatalogChampion = LookupsUnit & {
  shopUnit?: boolean
  curveTable?: GrowthPairs
  attributeValues?: Record<string, number[]>
  ability?: LookupsUnit['ability'] & {
    curveTable?: GrowthPairs
    attributeValues?: Record<string, number[]>
    footer?: { desc?: string, row?: string, values?: number[][], show?: boolean }[]
  }
}

/** 当前快照把 curveTable 放在英雄层；传给既有描述解析器时合并它。 */
export function championAbility(champion: CatalogChampion) {
  return {
    ...champion.ability,
    curveTable: champion.ability?.curveTable ?? champion.curveTable,
    attributeValues: champion.ability?.attributeValues ?? champion.attributeValues,
  }
}

export function championStars(champion: CatalogChampion): number[] {
  const ability = championAbility(champion)
  const stars = new Set<number>([1, 2, 3])
  for (const pairs of Object.values(ability.curveTable ?? {})) {
    for (const [star] of pairs) if (typeof star === 'number' && Number.isInteger(star) && star >= 1 && star <= 4) stars.add(star)
  }
  if (Object.values(ability.attributeValues ?? {}).some(values => values.length >= 4)) stars.add(4)
  return [...stars].sort((a, b) => a - b)
}
