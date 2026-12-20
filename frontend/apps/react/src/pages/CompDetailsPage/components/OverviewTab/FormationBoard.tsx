import type { BoardObject, CompDetail } from 'types'
import AssetImage from '@/components/common/AssetImage'
import { Champion } from '@/components/game/Champion'
import { Item } from '@/components/game/Item'
import { useGlobalStore } from '@/store/globalStore'
import { formatSourceRaw } from '@/utils/presentation'
import { boardObjectIssueLabel, boardObjectPositionText, boardObjectsState, boardObjectsStateLabel, hasPosition, objectsAtPosition, starTier } from '../../detailModel'
import { FormationCell } from './FormationCell'
import { COLS, getRowCol, ROWS } from './helpers'

export interface BoardUnit { unit: string, position?: number, stars?: number, items?: string[], ordinal?: number, carry?: boolean }

function FormationRoster({ entries }: { entries: BoardUnit[] }) {
  const unitsById = useGlobalStore(s => s.lookupsIndex.unitsById)
  const itemsById = useGlobalStore(s => s.lookupsIndex.itemsById)
  return <details className="km-details-expand km-board-details">
    <summary>棋子明细（{entries.length}）</summary>
    <ol className="km-board-roster">{entries.map((entry, index) => {
      const unit = unitsById[entry.unit]
      const stars = starTier(entry.stars)
      const copy = entries.slice(0, index + 1).filter(other => other.unit === entry.unit).length
      const repeated = entries.filter(other => other.unit === entry.unit).length > 1
      const coordinate = hasPosition(entry.position) ? getRowCol(entry.position) : undefined
      return <li key={`${entry.unit}-${entry.ordinal ?? index}`} className="km-board-detail" data-unit-id={entry.unit} data-unit-ordinal={entry.ordinal} data-position={hasPosition(entry.position) ? entry.position : undefined}>
        <Champion id={entry.unit} className="km-detail-portrait" unitOrdinal={entry.ordinal ?? index} starTier={stars} items={entry.items} />
        <div className="km-board-detail-copy"><strong>{unit?.name || entry.unit}{repeated && <span className="km-unit-copy">副本 {copy}</span>}</strong>
          <p className="km-details-note">{unit?.cost != null ? `${unit.cost}费` : '费用暂缺'}{!stars && ' · 星级暂缺'}{entry.carry ? ' · 核心' : ''}</p>
          <p className="km-details-note">{coordinate ? `来源站位 ${entry.position} · 第${coordinate.row + 1}行第${coordinate.col + 1}列` : '站位暂缺'}</p>
          {entry.items?.length ? <ul className="km-board-detail-items">{entry.items.map((id, itemIndex) => <li key={`${id}-${itemIndex}`}><Item id={id} className="km-detail-item" showTooltip={false} /><span>{itemsById[id]?.name || id}</span></li>)}</ul> : <p className="km-details-note">装备暂缺</p>}
        </div>
      </li>
    })}</ol>
  </details>
}

interface BoardObjectsProps {
  objects?: BoardObject[]
  complete?: boolean
  boardComplete?: boolean
  coverage?: CompDetail['coverage']
  missingFields?: string[]
  context?: string
}

/** 格内对象不借用英雄身份、费用、星级或装备；失败图标沿用实际 AssetImage。 */
function BoardObjectCell({ object }: { object: BoardObject }) {
  return <div className="km-board-unit km-board-object" data-board-object-id={object.objectId} title={`${object.name} · ${object.slot ?? '槽位未知'}`}>
    <div className="km-board-avatar"><AssetImage src={object.icon} alt={object.name} className="km-board-image" /></div>
  </div>
}

/** 独立于棋盘的折叠诊断：缺位、冲突与旧快照未知状态均不丢失。 */
export function BoardObjectsDetails({ objects = [], complete, boardComplete, coverage, missingFields, context }: BoardObjectsProps) {
  return <details className="km-details-expand km-board-objects" data-objects-state={boardObjectsState(complete)} data-board-complete={boardComplete === undefined ? 'unknown' : String(boardComplete)}>
    <summary>棋盘对象（{objects.length}） · {boardObjectsStateLabel(complete)} · {boardComplete === true ? '整板完整' : boardComplete === false ? '整板不完整' : '整板完整性未知'}</summary>
    {context && <p className="km-details-note">{context}</p>}
    {coverage && <p className="km-details-note">coverage：{formatSourceRaw(coverage)}</p>}
    {!!missingFields?.length && <p className="km-details-note">missingFields：{formatSourceRaw(missingFields)}</p>}
    <ol className="km-details-stack km-board-object-list">{objects.map(object => <li key={object.objectId} className="km-board-detail" data-board-object-id={object.objectId} data-board-source={JSON.stringify(object.boardSource)}>
      <AssetImage src={object.icon} alt={object.name} className="km-detail-portrait" />
      <div className="km-board-detail-copy"><strong>{object.name} · {object.slot ?? '槽位未知'}</strong>
        <p className="km-details-note">{boardObjectPositionText(object)} · {object.placementAvailable ? '位置可用' : '位置不可用'}</p>
        <p className="km-details-note">对象 ID：{object.objectId} · 源 ID：{formatSourceRaw(object.sourceId)} · 元数据 ID：{formatSourceRaw(object.metadataId)} · 类型：{object.kind}</p>
        <p className="km-details-note">rawCell：{formatSourceRaw(object.rawCell)}</p>
        <p className="km-details-note">boardSource：{formatSourceRaw(object.boardSource)}</p>
        <p className="km-details-note">{object.issues.length ? object.issues.map(code => `${boardObjectIssueLabel(code)}（${code}）`).join('；') : '来源未记录对象问题'}</p>
      </div>
    </li>)}</ol>
  </details>
}

/** Position 已由数据层转为1..28；这里仅沿用既有getRowCol，保留稀疏格与副本。 */
export function FormationBoard({ entries, highlighted, objects, complete, boardComplete, coverage, missingFields, context }: { entries: BoardUnit[], highlighted?: (unit: string) => boolean } & BoardObjectsProps) {
  const cells: BoardUnit[][][] = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => []))
  entries.forEach((entry) => {
    if (!hasPosition(entry.position)) return
    const { row, col } = getRowCol(entry.position)
    cells[row]![col]!.push(entry)
  })
  return <>
    <div className="km-formation" role="group" aria-label="4行7列站位棋盘，上方为前排，下方为后排">
      <div className="km-board-edge">前排 · 面向对手</div>
      <div className="km-board-grid">{cells.map((row, rowIndex) => <div key={rowIndex} className="km-board-row" data-board-row={rowIndex}>
        {row.map((entriesAtCell, colIndex) => {
          const position = (3 - rowIndex) * 7 + colIndex + 1
          const atCell = objectsAtPosition(objects, position)
          const object = atCell.length === 1 && atCell[0]!.placementAvailable ? atCell[0] : undefined
          return <div key={colIndex} className="km-board-cell" data-position={position} data-board-row={rowIndex} data-board-col={colIndex}>
            {entriesAtCell.length ? entriesAtCell.map((entry, index) => <FormationCell key={`${entry.unit}-${entry.ordinal ?? index}`} champion={entry.unit} items={entry.items} stars={entry.stars} ordinal={entry.ordinal} isHighlighted={highlighted?.(entry.unit)} isDimmed={highlighted ? !highlighted(entry.unit) : false} />) : object ? <BoardObjectCell object={object} /> : <FormationCell />}
          </div>
        })}
      </div>)}</div>
      <div className="km-board-edge">后排 · 己方</div>
    </div>
    <FormationRoster entries={entries} />
    <BoardObjectsDetails objects={objects} complete={complete} boardComplete={boardComplete} coverage={coverage} missingFields={missingFields} context={context} />
  </>
}
