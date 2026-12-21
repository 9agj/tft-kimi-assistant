/** T29/s19-live-crosscheck-v2：纯规则的共同类型；不包含文件、网络、版本排序或缓存选择。 */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
export type SourceFamily =
  | 'lookup' | 'metatft-pool' | 'metatft-stats' | 'metatft-catalog'
  | 'metatft-units' | 'metatft-items' | 'metatft-detail' | 'metatft-ranking'
  | 'opgg-stats' | 'opgg-detail' | 'opgg-build-up' | 'opgg-recommended'
  | 'datatft-list' | 'datatft-guide' | 'datatft-positions'
export interface EligibilitySummary {
  schemaVersion: 1
  policy: 's19-live-crosscheck-v2'
  status: 'eligible' | 'ineligible'
  coverage: 'complete' | 'partial'
}
/** A producer draft may omit only the two values derived from the document graph. */
export interface SnapshotEligibilityDraft {
  schemaVersion: 1
  policy: 's19-live-crosscheck-v2'
  status?: 'eligible' | 'ineligible'
  coverage?: 'complete' | 'partial'
}
export function currentPatch(value: unknown): boolean
export function feedConflict(value: unknown): 'SOURCE_PBE' | 'PATCH_CONFLICT' | null
export interface Issue {
  code: string
  sourceId?: string
  path?: string
  recordId?: string
}
export interface Evidence {
  id: string
  sha256: string
  bytes: number
  capturedAt: string
  httpStatus: number
  request: {
    method: 'GET' | 'POST'
    /** 安全公开 URL；identity 与其已允许的公开查询参数逐值匹配。 */
    url: string
    identity: Record<string, string>
  }
  /** 原 JSONPointer → 原身份值。缺失时不造键，null/数值/字符串不互换。 */
  observed: Record<string, JsonValue>
}
export interface Converter { id: string; version: string; sha256: string }
export interface PatchInfo {
  status: 'exact' | 'base-only' | 'unknown' | 'conflict'
  base: string | null
  sub: string | null
  basis: Array<{ evidenceId: string; pointer: string }>
  inheritedFrom?: string
}
export type PatchReference = string | string[]
export interface SourceQualification {
  family: string
  ruleId: string
  state: 'verified' | 'unavailable' | 'unknown' | 'rejected'
  issues: Issue[]
  evidence: Evidence[]
  converters: Converter[]
  patchInfo: PatchInfo
  method?: 'cross-check'
  crossCheck?: LookupCrossCheck
}
export interface OutputBinding {
  sourceIds: string[]
  /** 精确业务 ID；详情 facet 为 compId#/<facet>，不是通配符或数组序号。 */
  records?: Record<string, string[]>
}
export interface SnapshotEligibility extends EligibilitySummary {
  sources: Record<string, SourceQualification>
  bindings: Record<string, OutputBinding>
}
export interface EligibilityResult extends SnapshotEligibility { issues: Issue[] }
export interface SourceAssessmentInput {
  family: SourceFamily | string
  captures: readonly Evidence[]
  relatedSources?: Readonly<Record<string, SourceQualification>>
  /** 生产者必须由实际转换模块 bytes 核验，不是用户自填的信任开关。 */
  converterFacts: readonly Converter[]
  crossCheckFacts?: LookupCrossCheckFacts
}
export interface FileFact { size: number; sha256: string }
export type FileFacts = Readonly<Record<string, FileFact>>
export interface SnapshotManifest {
  version: string
  set: 'TFTSet19'
  season: 'S19'
  queue: 'RANKED_TFT'
  patch?: string
  eligibility: EligibilitySummary | SnapshotEligibilityDraft
  files: Array<{ path: string; size: number; sha256: string }>
  bundle: { path: string; size: number; sha256: string }
  [key: string]: unknown
}
export interface SnapshotEligibilityInput {
  manifest: SnapshotManifest | unknown
  /** 精确 api/ 路径到同份 bytes 的解析值；不得拼包。 */
  documents: Readonly<Record<string, unknown>>
  /** 同一原 bytes 的大小/SHA，和 manifest.files/documents 文件集合完全一致。 */
  fileFacts: FileFacts
}
export const SOURCE_RULES: Readonly<Record<SourceFamily, string>>
export function assessSourceEligibility(input?: SourceAssessmentInput): SourceQualification
/** t74 抓取事实：只判「相应项是否已抓取」，不判快照是否合格。 */
export type AcquisitionState = 'complete' | 'partial' | 'none' | 'rejected'
export interface AcquisitionBasis {
  kind: 'explicit-baseline' | 'source-current'
  evidenceId: string | null
  /** 依据落在证据的哪个字段；source-current 只认 metatft 的 patch=current 与 opgg 的 active==generation。 */
  pointer: string
}
export interface AcquisitionResult {
  family: string
  ruleId: 's19-acquisition-v1'
  state: AcquisitionState
  captureComplete: boolean
  targetDataFetchComplete: boolean
  setConfirmed: boolean
  version: { status: PatchInfo['status']; base: string | null; sub: string | null }
  basis: AcquisitionBasis[]
  issues: Issue[]
  evidence: Evidence[]
}
export interface AcquisitionInput { family: SourceFamily | string; captures: readonly Evidence[] }
/**
 * 19c 抓取判据：取得当前小版本(19.1c)或来源自证的当前最新 S19 阵容，即 targetDataFetchComplete；
 * 不以完整 lookup 的 formal-release-proof 作为抓取门槛，也不把抓取完成当成快照合格
 * （数据完整性、交叉核对与构建验收各自独立判断）。
 */
export function assessAcquisition(input?: AcquisitionInput): AcquisitionResult
export function validateSnapshotEligibility(input?: SnapshotEligibilityInput): EligibilityResult
/** Purely derives the final summary; draft status/coverage may be omitted but are never inferred from a declaration. */
export function deriveSnapshotEligibility(input?: SnapshotEligibilityInput): EligibilityResult
export function assertSnapshotEligibility(input?: SnapshotEligibilityInput): EligibilityResult
export function formatPatchLabel(info: PatchInfo): string
export class EligibilityError extends Error {
  readonly code: string
  readonly issues: Issue[]
  constructor(result: EligibilityResult)
}

/** 分阶段消费只扩展共享纯核；ready/verified 不是整包 eligible。 */
export type SnapshotBootstrapPath =
  | 'api/seasons.json' | 'api/lookups.json' | 'api/comps.json' | 'api/units.json'
  | 'api/items.json' | 'api/augments.json' | 'api/unitItems.json' | 'api/meta.json'
export type DeepReadonly<T> = T extends readonly (infer V)[]
  ? readonly DeepReadonly<V>[]
  : T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T
export interface SnapshotIdentity {
  readonly version: string
  readonly bundleSha256: string
}
/** 编译期 opaque；运行时另由核内私有构造凭据及实例私有字段核身份。 */
declare const snapshotEligibilityContextBrand: unique symbol
export interface SnapshotEligibilityContext {
  readonly [snapshotEligibilityContextBrand]: true
  readonly identity: SnapshotIdentity
  readonly manifest: DeepReadonly<SnapshotManifest>
  readonly meta: DeepReadonly<Record<string, unknown>>
  readonly sources: DeepReadonly<Record<string, SourceQualification>>
  readonly bindings: DeepReadonly<Record<string, OutputBinding>>
  readonly coverage: EligibilitySummary['coverage']
  readonly compIds: readonly string[]
  readonly checkedPaths: readonly SnapshotBootstrapPath[]
  readonly pendingPaths: readonly string[]
}
export interface SnapshotBootstrapInput {
  readonly manifest: unknown
  readonly documents: Readonly<Record<string, unknown>>
  readonly fileFacts: FileFacts
}
export type SnapshotBootstrapResult =
  | { readonly phase: 'bootstrap'; readonly status: 'ready'; readonly issues: readonly []; readonly context: SnapshotEligibilityContext }
  | { readonly phase: 'bootstrap'; readonly status: 'rejected'; readonly issues: readonly Issue[]; readonly context: null }
export interface SnapshotDocumentInput {
  readonly context: SnapshotEligibilityContext
  readonly path: string
  readonly document: unknown
  readonly fileFact: FileFact
}
export interface SnapshotDocumentResult {
  readonly phase: 'document'
  readonly status: 'verified' | 'rejected'
  readonly identity: SnapshotIdentity | null
  readonly path: string
  readonly issues: readonly Issue[]
}
export const SNAPSHOT_BOOTSTRAP_PATHS: readonly SnapshotBootstrapPath[]
export function validateSnapshotBootstrap(input?: SnapshotBootstrapInput): SnapshotBootstrapResult
export function validateSnapshotDocument(input: SnapshotDocumentInput): SnapshotDocumentResult

/** Q2′事实与判定；observed以artifact为根，不能冒充HTTP原体。 */
export type LookupProvider = 'datatft' | 'metatft' | 'opgg'
export type LookupTable = 'units' | 'items' | 'traits' | 'augments'
export interface LookupRef { artifactId: string; pointer: string }
export interface LookupFieldScope { meaning: string; unit: string; level: string; state: string; patch: string }
export interface LookupObservation {
  provider: LookupProvider
  rawId: string
  canonicalId: string
  entityKind: 'unit' | 'board-object' | 'item' | 'trait' | 'augment'
  refs: LookupRef[]
  fields: Record<string, { state: 'value' | 'missing' | 'null' | 'empty'; raw?: JsonValue; refs: LookupRef[]; scope?: LookupFieldScope }>
}
export interface LookupCrossCheck {
  schemaVersion: 1
  ruleId: 'lookup-crosscheck-v1'
  target: { set: 'TFTSet19'; patch: '19.1c' }
  providers: Record<LookupProvider, { state: 'usable' | 'unknown' | 'unavailable' | 'rejected'; issues: Issue[]; identityRefs: LookupRef[] }>
  artifacts: Array<{ id: string; kind: 'http-body' | 'derived-json'; sha256: string; bytes: number; parentIds: string[]; converterId?: string; observed: Record<string, JsonValue> }>
  aliases: Array<{ from: string; to: string; basis: LookupRef }>
  observations: Record<LookupTable, LookupObservation[]>
  rows: Array<{
    key: string; table: LookupTable; canonicalId: string; disposition: 'accepted' | 'excluded'
    matchedSources: LookupProvider[]; notCoveredSources: LookupProvider[]; issues: Issue[]
    fields: Record<string, {
      state: 'checked' | 'unchecked' | 'uncovered' | 'hidden-conflict' | 'conflict' | 'missing'
      refs: LookupRef[]
      issues: Issue[]
      /** Original source scalar/array, kept separate from output projection. */
      rawValue?: JsonValue
      rawType?: 'null' | 'boolean' | 'number' | 'string' | 'array' | 'object'
    }>
    output?: JsonValue
  }>
  counts: Record<LookupTable, { candidates: number; accepted: number; excluded: number; hiddenFields: number }>
  cascades: Array<{ path: string; recordId: string; issue: Issue; causedBy: string[] }>
}
export type LookupCrossCheckFacts = Omit<LookupCrossCheck, 'rows' | 'counts'> & Partial<Pick<LookupCrossCheck, 'rows' | 'counts'>>
