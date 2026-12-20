import type { Comp } from 'types'
import {
  DEFAULT_AVG_PLACE,
  LOW_PICK_RATE_THRESHOLD,
  METRIC_WEIGHTS,
  NORMALIZATION_CONFIG,
  TIER_PERCENTILES,
} from './constants'

/**
 * OP.GG 等来源把原始评级写成对象（如 { tier: 'S', rank: 4 }）。
 * 展示层只接受字符串档位：这里统一取出 tier 文本，取不到时返回 null（未评级）。
 */
export function sourceTierText(raw: unknown): string | null {
  if (typeof raw === 'string') return raw.trim() ? raw.trim() : null
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>
    for (const key of ['tier', 'grade', 'label', 'text']) {
      const value = record[key]
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
  }
  return null
}

/** 把 comp.sourceTier 规范成字符串；已是字符串/null 时原样返回同一个对象。 */
export function normalizeCompTier<T extends Comp>(comp: T): T {
  const tier = sourceTierText(comp.sourceTier)
  if (tier === (comp.sourceTier ?? null)) return comp
  return { ...comp, sourceTier: tier }
}

/**
 * dataTFT 独立使用站点档位；缺失档位保持未评级，不进入 MetaTFT 百分位池。
 * 用户要求「和大数据网站一样的分级，不擅自分级」。
 */
function siteTierOf(comp: Comp): CompTier | null {
  // 只有 dataTFT 抓来的阵容才用站点档位；MetaTFT 阵容仍按我们自己的百分位
  if (comp.source !== 'datatft')
    return null
  const raw = comp.sourceTier ?? comp.datatftTier ?? comp.tier
  if (!raw)
    return null
  const t = String(raw).toUpperCase()
  return t === 'S' || t === 'A' || t === 'B' || t === 'C' || t === 'D' ? t : null
}

/**
 * 阵容评级类型
 */
type CompTier = 'S' | 'A' | 'B' | 'C' | 'D'

/**
 * 阵容类型
 */
type CompCategory = 'normal' | 'low_pickrate'

/**
 * 增强的阵容数据
 */
export interface EnhancedCompData extends Comp {
  /** 计算后的评级 */
  calculatedTier: string
  /** 评级来源独立于展示数据，OP 等档位原样保留 */
  ratingSource: 'metatft' | 'datatft' | 'opgg' | 'unknown'
  /** 阵容类型（普通/低出场率） */
  category: CompCategory
  /** 综合得分 */
  score: number | null
}

/**
 * 分组后的阵容数据
 */
export interface GroupedComps {
  tier: string
  normal: EnhancedCompData[]
  lowPickrate: EnhancedCompData[]
}

/**
 * 通用归一化函数
 * 将任意范围的值映射到 0-100 区间
 *
 * @param value 原始值
 * @param min 最小值
 * @param max 最大值
 * @param reverse 是否反向（true: 值越小分数越高，如平均排名）
 * @returns 归一化后的分数 (0-100)
 */
function normalize(value: number, min: number, max: number, reverse = false): number {
  const clampedValue = Math.max(min, Math.min(max, value))
  const normalized = (clampedValue - min) / (max - min)
  const score = reverse ? (1 - normalized) : normalized
  return score * 100
}

/**
 * 指数变换函数
 * 用于强调极端值，适合需要放大差异的指标
 *
 * @param normalizedScore 归一化分数 (0-100)
 * @param exponent 指数因子 (> 1: 强调高分，< 1: 压缩差异)
 * @returns 变换后的分数 (0-100)
 */
function exponentialTransform(normalizedScore: number, exponent = 2): number {
  const ratio = normalizedScore / 100
  return (ratio ** exponent) * 100
}

/**
 * 对数变换函数
 * 用于压缩差异，适合范围跨度大的指标
 *
 * @param normalizedScore 归一化分数 (0-100)
 * @returns 变换后的分数 (0-100)
 */
function logarithmicTransform(normalizedScore: number): number {
  const ratio = normalizedScore / 100
  // 使用 log(1 + x) 保证平滑过渡
  return (Math.log(1 + ratio) / Math.log(2)) * 100
}

/**
 * S 型曲线变换（Sigmoid）
 * 用于平滑过渡，适合需要在中间值附近快速变化的指标
 *
 * @param normalizedScore 归一化分数 (0-100)
 * @param steepness 陡峭度 (默认 10)
 * @returns 变换后的分数 (0-100)
 */
function sigmoidTransform(normalizedScore: number, steepness = 10): number {
  const x = (normalizedScore - 50) / 50 // 映射到 [-1, 1]
  const sigmoid = 1 / (1 + Math.exp(-steepness * x))
  return sigmoid * 100
}

/**
 * 计算阵容综合得分
 * @param comp 阵容数据
 * @returns 综合得分（0-100）
 */
function calculateCompScore(comp: Comp): number {
  // ========== 1. 平均排名得分（权重 40%）==========
  const avgPlace = comp.avg || DEFAULT_AVG_PLACE
  const avgPlaceNormalized = normalize(
    avgPlace,
    NORMALIZATION_CONFIG.avgPlace.min,
    NORMALIZATION_CONFIG.avgPlace.max,
    true, // 反向：排名越小分数越高
  )
  const avgPlaceScore = exponentialTransform(avgPlaceNormalized, 2)

  // ========== 2. 前四率得分（权重 20%）==========
  const top4Rate = comp.top4Rate || 0
  const top4Score = normalize(
    top4Rate,
    NORMALIZATION_CONFIG.top4Rate.min,
    NORMALIZATION_CONFIG.top4Rate.max,
  )

  // ========== 3. 吃鸡率得分（权重 10%）==========
  const firstPlaceRate = comp.firstRate || 0
  const firstPlaceNormalized = normalize(
    firstPlaceRate,
    NORMALIZATION_CONFIG.firstPlaceRate.min,
    NORMALIZATION_CONFIG.firstPlaceRate.max,
  )
  const firstPlaceScore = sigmoidTransform(firstPlaceNormalized, 8)

  // ========== 4. 选取率得分（权重 30%）==========
  // 缺失选取率（如 dataTFT 独有阵容）时不参与评分，权重按其余三项重分配，
  // 避免把“没有这个指标”当成“最低分”。
  const hasPickRate = typeof comp.pickRate === 'number' && Number.isFinite(comp.pickRate)
  const pickRate = hasPickRate ? comp.pickRate! : NORMALIZATION_CONFIG.pickRate.min
  const pickRateNormalized = normalize(
    pickRate,
    NORMALIZATION_CONFIG.pickRate.min,
    NORMALIZATION_CONFIG.pickRate.max,
  )
  const pickRateScore = logarithmicTransform(pickRateNormalized)

  // ========== 加权计算综合得分 ==========
  const baseWeight = METRIC_WEIGHTS.avgPlace + METRIC_WEIGHTS.top4Rate + METRIC_WEIGHTS.firstPlaceRate
  const weights = hasPickRate
    ? METRIC_WEIGHTS
    : {
        avgPlace: METRIC_WEIGHTS.avgPlace / baseWeight,
        top4Rate: METRIC_WEIGHTS.top4Rate / baseWeight,
        firstPlaceRate: METRIC_WEIGHTS.firstPlaceRate / baseWeight,
        pickRate: 0,
      }

  const totalScore
    = avgPlaceScore * weights.avgPlace
      + top4Score * weights.top4Rate
      + firstPlaceScore * weights.firstPlaceRate
      + pickRateScore * weights.pickRate

  return Math.max(0, Math.min(100, totalScore))
}

/**
 * 根据得分和百分位计算评级
 * 使用百分位数确保评级分布合理
 *
 * @param _score 综合得分（仅用于排序，不直接用于评级判定）
 * @param percentile 当前阵容的百分位（0-1）
 * @returns 评级
 */
function getCompTier(_score: number, percentile: number): CompTier {
  // 基于百分位分配评级
  if (percentile <= TIER_PERCENTILES.S)
    return 'S'
  if (percentile <= TIER_PERCENTILES.A)
    return 'A'
  if (percentile <= TIER_PERCENTILES.B)
    return 'B'
  if (percentile <= TIER_PERCENTILES.C)
    return 'C'
  return 'D'
}

/**
 * 判断阵容是否为低出场率阵容
 *
 * @param comp 阵容数据
 * @returns 是否为低出场率阵容
 */
function isLowPickrateComp(comp: Comp): boolean {
  // 没有选取率的阵容（dataTFT 独有）不按“低出场率”处理，否则会被折进折叠区
  if (typeof comp.pickRate !== 'number' || !Number.isFinite(comp.pickRate))
    return false
  return comp.pickRate < LOW_PICK_RATE_THRESHOLD
}

/**
 * 增强阵容数据（计算评级和分类）
 * 新算法：
 * 1. 识别低出场率阵容（选取率 < 0.25% 且平均排名 < 4.5）
 * 2. 对普通阵容进行评分和 SABCD 评级（使用百分位）
 * 3. 对低出场率阵容单独评分和 SABCD 评级（使用百分位）
 * 4. 合并两组阵容
 *
 * @param comps 原始阵容数据
 * @returns 增强后的阵容数据
 */
function enhanceComps(comps: Comp[]): EnhancedCompData[] {
  const normal: Comp[] = []
  const lowPickrate: Comp[] = []
  const independent: EnhancedCompData[] = []
  for (const comp of comps.map(normalizeCompTier)) {
    // 调用方先经同一 handle 资格门；缺 source 仅识别真实 ranked ID，不再兼容 _pbe。
    const isMeta = comp.source === 'metatft' || (comp.source === undefined && /^comp_19_[0-9]+_[0-9]+_ranked$/.test(comp.compId ?? '') && !comp.sourceKind)
    const hasStats = comp.statsAvailable !== false && [comp.avg, comp.top4Rate, comp.firstRate].every(value => typeof value === 'number' && Number.isFinite(value))
    if (isMeta && hasStats) {
      ;(isLowPickrateComp(comp) ? lowPickrate : normal).push(comp)
      continue
    }
    const ratingSource = comp.source === 'opgg' ? 'opgg' : comp.source === 'datatft' ? 'datatft' : 'unknown'
    independent.push({
      ...comp,
      calculatedTier: ratingSource === 'opgg' ? (comp.sourceTier || 'Unrated') : siteTierOf(comp) ?? 'Unrated',
      ratingSource,
      category: 'normal',
      score: null,
    })
  }
  const grade = (rows: Comp[], category: CompCategory): EnhancedCompData[] => rows
    .map(comp => ({ comp, score: calculateCompScore(comp) }))
    .sort((a, b) => b.score - a.score)
    .map(({ comp, score }, index) => ({
      ...comp,
      ...(comp.source === undefined && /^comp_19_[0-9]+_[0-9]+_ranked$/.test(comp.compId ?? '') ? { source: 'metatft' } : {}),
      score, category, ratingSource: 'metatft',
      calculatedTier: getCompTier(score, (index + 1) / rows.length),
    }))
  return [...grade(normal, 'normal'), ...grade(lowPickrate, 'low_pickrate'), ...independent]
}

export type CompSortField = 'composite' | 'rank' | 'matches' | 'source'

/** 缺失值始终排在真实值之后，0 是有效统计。 */
function compareMetric(a: number | null | undefined, b: number | null | undefined, descending = false) {
  const hasA = typeof a === 'number' && Number.isFinite(a)
  const hasB = typeof b === 'number' && Number.isFinite(b)
  if (!hasA || !hasB) return hasA ? -1 : hasB ? 1 : 0
  return descending ? b - a : a - b
}

function groupCompsByTier(comps: EnhancedCompData[], sortField: CompSortField = 'composite'): GroupedComps[] {
  const sort = (a: EnhancedCompData, b: EnhancedCompData) => {
    if (sortField === 'rank') return compareMetric(a.avg, b.avg)
    if (sortField === 'matches') return compareMetric(a.pickRate, b.pickRate, true)
    if (sortField === 'source') return (a.source || 'metatft').localeCompare(b.source || 'metatft')
    return compareMetric(a.score, b.score, true)
  }
  if (sortField !== 'composite') {
    const sorted = [...comps].sort(sort)
    return sorted.length ? [{ tier: 'all', normal: sorted, lowPickrate: [] }] : []
  }
  const order = ['S', 'A', 'B', 'C', 'D', 'Unrated']
  const groups = new Map<string, GroupedComps>()
  for (const comp of comps) {
    // OP.GG 的 OP/S 等站点原始档位是独立分组，和 MetaTFT/dataTFT 的 S-D 无等价关系。
    const key = comp.ratingSource === 'opgg' ? `OP.GG ${comp.calculatedTier}` : comp.calculatedTier
    const group = groups.get(key) ?? { tier: key, normal: [], lowPickrate: [] }
    ;(comp.category === 'low_pickrate' ? group.lowPickrate : group.normal).push(comp)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => {
    const ai = order.indexOf(a.tier), bi = order.indexOf(b.tier)
    return (ai < 0 ? order.length : ai) - (bi < 0 ? order.length : bi)
  }).map(group => ({ ...group, normal: group.normal.sort(sort), lowPickrate: group.lowPickrate.sort(sort) }))
}

/**
 * 处理阵容数据（增强 + 分组）
 *
 * @param comps 原始阵容数据
 * @param sortField 排序字段
 * @returns 分组后的阵容数据
 */
export function processComps(comps: Comp[], sortField: CompSortField = 'composite'): GroupedComps[] {
  const enhanced = enhanceComps(comps)
  return groupCompsByTier(enhanced, sortField)
}
