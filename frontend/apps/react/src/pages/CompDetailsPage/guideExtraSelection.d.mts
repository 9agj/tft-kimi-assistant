export interface GuideExtraEntry extends Record<string, unknown> {
  source: 'datatft' | 'metatft' | 'opgg'
  compId: string
  title: string
}

export declare function selectGuideExtraEntry(
  document: unknown,
  compId: string,
  snapshotCompIds: readonly string[] | undefined,
): GuideExtraEntry | undefined
