// 纯机械转换和引用诊断；无I/O、网络、时钟、eval、资格判定。
export const CONVERTER_VERSION = 'datatft-lookups-v1'
// dataTFT/006.body SHA-256 80a477d6...9723: normalizer [755624,755842),
// quality [1226295,1226389), labels [1232691,1232800). No image-name inference.
const AUGMENT_RARITY_BY_QUALITY = Object.freeze(['Silver', 'Gold', 'Prismatic'])
const own = (x, k) => x !== null && typeof x === 'object' && Object.hasOwn(x, k)
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const copy = x => structuredClone(x)
const number = x => typeof x === 'number' && Number.isFinite(x)
const idNumber = x => number(x) && Number.isSafeInteger(x)
const text = x => typeof x === 'string'
const texts = x => Array.isArray(x) && x.every(text)
const esc = x => String(x).replace(/~/g, '~0').replace(/\//g, '~1')
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/
const aliasesAllowed = Object.freeze({
  DA_Ahri19: 'DA_19_Ahri',
  DA_SeraphineIndie19: 'DA_Seraphine19_Indie',
})
function at(row, path) {
  let value = row
  for (const key of path.split('/')) {
    if (!own(value, key)) return { present: false }
    value = value[key]
  }
  return { present: true, value }
}
function makeIndex(rows, key) {
  const result = new Map()
  for (const row of rows) {
    const value = key(row)
    if (value === undefined || value === null || value === '') continue
    if (!result.has(value)) result.set(value, [])
    result.get(value).push(row)
  }
  return result
}
function csvIds(value) {
  if (typeof value !== 'string') return null
  if (value === '') return []
  const tokens = value.split(',')
  if (!tokens.every(token => /^\d+$/.test(token) && Number.isSafeInteger(Number(token)))) return null
  return tokens.map(token => ({ token, number: Number(token) }))
}

export function convertDataTftS19(raw, { config = null, meta = null, identities = null } = {}) {
  if (!record(raw)) throw new TypeError('Expected already-decoded dataTFT JSON object')
  const lookup = { units: [], items: [], traits: [], augments: [], _metadata: { set: 'TFTSet19' } }
  const report = {
    converter: { id: 'server/datatft-lookups.mjs', version: CONVERTER_VERSION },
    identities: { supplied: identities === null ? null : copy(identities), bytesVerifiedHere: false },
    qualification: 'not-assessed-by-this-converter', metadataMeaning: 'conversion-selector-only',
    rows: [], fields: [], edges: [], issues: [], aliases: [], sourceWarnings: [],
    tableCounts: {}, groupLengths: [],
  }
  const issue = (code, pointer, detail) => report.issues.push({ code, pointer, detail })
  const missingTarget = (target, reason, sourcePointer = null, sourceValue) => {
    const row = { target, sourcePointer, state: 'unmapped', reason }
    if (sourceValue !== undefined) row.sourceValue = copy(sourceValue)
    report.fields.push(row)
  }
  function value(row, base, path, target, kind, nullable = false) {
    const cell = at(row, path)
    const trace = { target, sourcePointer: `${base}/${path}`, operation: kind }
    report.fields.push(trace)
    if (!cell.present) { trace.state = 'missing'; return undefined }
    const v = cell.value
    trace.sourceValue = copy(v)
    trace.sourceType = v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v
    trace.state = v === null ? 'null' : v === '' ? 'empty-string'
      : Array.isArray(v) && v.length === 0 ? 'empty-array' : 'value'
    if (v === null) return nullable ? null : undefined
    let result
    if (kind === 'id' && text(v) && v.length > 0) result = v
    else if (kind === 'text' && text(v)) result = v
    else if (kind === 'number' && number(v)) result = v
    else if (kind === 'boolean' && typeof v === 'boolean') result = v
    else if (kind === 'texts' && texts(v)) result = copy(v)
    else if (kind === 'number-string' && text(v) && decimal.test(v) && number(Number(v))) result = Number(v)
    if (result === undefined) trace.state = 'type-or-format-unmapped'
    return result
  }
  function put(out, key, row, base, path, target, kind, nullable = false) {
    const v = value(row, base, path, target, kind, nullable)
    if (v !== undefined) out[key] = v
  }
  function preserveUnprovedSeries(row, base, sourceField, target) {
    const cell = at(row, sourceField)
    const trace = { target, sourcePointer: `${base}/${sourceField}`, state: 'unmapped',
      operation: 'preserve-complete-series; no certified scalar/star selection', sourcePresent: cell.present }
    if (cell.present) {
      trace.sourceValue = copy(cell.value)
      if (text(cell.value)) {
        const tokens = cell.value.split('/')
        if (tokens.length && tokens.every(token => decimal.test(token) && number(Number(token)))) trace.series = tokens.map(Number)
      }
    }
    report.fields.push(trace)
  }
  function table(name) {
    if (!Array.isArray(raw[name])) {
      issue('MISSING_OR_INVALID_TABLE', `/${name}`, { present: own(raw, name), type: typeof raw[name] })
      report.tableCounts[name] = null
      return []
    }
    report.tableCounts[name] = raw[name].length
    return raw[name]
  }
  function wrapRows(rows, tableName) {
    return rows.map((source, index) => {
      const pointer = `/${tableName}/${index}`
      const entry = { pointer, table: tableName, raw: copy(source), normalizedPointer: null }
      report.rows.push(entry)
      if (!record(source)) issue('INVALID_SOURCE_ROW', pointer, { value: copy(source) })
      if (Array.isArray(source?.missing)) report.sourceWarnings.push({ pointer: `${pointer}/missing`, value: copy(source.missing) })
      return { source, pointer, entry, out: {} }
    })
  }
  const heroes = wrapRows(table('heros19'), 'heros19')
  const summons = wrapRows(table('summons19'), 'summons19')
  const races = wrapRows(table('races19'), 'races19')
  const jobs = wrapRows(table('jobs19'), 'jobs19')
  const equips = wrapRows(table('equips19'), 'equips19')
  const hexGroups = table('hexs19')
  const allTraits = [...races, ...jobs]
  const traitIndexes = {
    race: makeIndex(races, row => idNumber(row.source?.raceId) ? row.source.raceId : undefined),
    job: makeIndex(jobs, row => idNumber(row.source?.jobId) ? row.source.jobId : undefined),
  }
  const equipIndex = makeIndex(equips, row => idNumber(row.source?.equipId) ? row.source.equipId : undefined)
  const seasonRules = config?.gameData?.seasonRules?.['19']
  const suppliedAliases = seasonRules?.heroAliases
  const usableAliases = new Map()
  if (!record(suppliedAliases) || seasonRules.schemaVersion !== 1 || seasonRules.season !== '19') {
    issue('ALIAS_RULES_UNAVAILABLE', '/gameData/seasonRules/19', 'No aliases inferred')
  } else {
    for (const [from, to] of Object.entries(suppliedAliases)) {
      if (!own(aliasesAllowed, from) || aliasesAllowed[from] !== to) {
        issue('UNREVIEWED_ALIAS', `/gameData/seasonRules/19/heroAliases/${esc(from)}`, { from, to })
      } else usableAliases.set(from, to)
    }
  }
  function resolveTrait(namespace, numericId, sourcePointer) {
    const matches = traitIndexes[namespace]?.get(numericId) ?? []
    const target = matches.length === 1 && text(matches[0].source?.key) && matches[0].source.key !== ''
      ? matches[0].source.key : null
    report.edges.push({ kind: 'trait-membership', namespace, sourcePointer, numericId,
      candidates: matches.map(row => ({ pointer: row.pointer, key: row.source?.key })), target })
    if (target === null) issue('UNRESOLVED_OR_CONFLICTING_TRAIT_ID', sourcePointer, { namespace, numericId })
    return target
  }
  for (const ctx of heroes) {
    const { source: row, pointer: p, out, entry } = ctx
    const n = lookup.units.length, t = `/units/${n}`
    entry.normalizedPointer = t
    for (const [to, from, kind] of [
      ['apiName', 'key', 'id'], ['name', 'displayName', 'text'], ['cost', 'price', 'number'],
      ['code', 'code', 'text'], ['role', 'roleKey', 'text'],
      ['characterName', 'searchNames/US/0', 'text'], ['en_name', 'searchNames/US/0', 'text'],
      ['shopUnit', 'shopUnit', 'boolean'], ['icon', 'icon', 'text'],
      ['squareIcon', 'squareIcon', 'text'], ['tileIcon', 'tileIcon', 'text'],
    ]) put(out, to, row, p, from, `${t}/${to}`, kind)
    if (usableAliases.has(out.apiName)) {
      const from = out.apiName, to = usableAliases.get(from)
      out.apiName = to
      report.aliases.push({ sourcePointer: `${p}/key`, from, to,
        configPointer: `/gameData/seasonRules/19/heroAliases/${esc(from)}` })
    }
    out.stats = {}
    for (const [to, from, kind] of [
      ['armor', 'armor', 'number'], ['magicResist', 'spellBlock', 'number'],
      ['initialMana', 'startMagic', 'number'], ['mana', 'magic', 'number'], ['range', 'attackRange', 'number'],
      ['attackSpeed', 'attackSpeed', 'number-string'],
    ]) put(out.stats, to, row, p, from, `${t}/stats/${to}`, kind, true)
    for (const [key, field] of [['hp', 'lifeData'], ['damage', 'attackData']]) preserveUnprovedSeries(row, p, field, `${t}/stats/${key}`)
    for (const f of ['critChance', 'critMultiplier']) missingTarget(`${t}/stats/${f}`, 'No certified source field')
    out.ability = {}
    put(out.ability, 'name', row, p, 'skillName', `${t}/ability/name`, 'text')
    put(out.ability, 'desc', row, p, 'skillDetail2', `${t}/ability/desc`, 'text')
    for (const f of ['icon', 'variables', 'tooltipElements', 'calculations', 'curveTable', 'attributeValues']) {
      missingTarget(`${t}/ability/${f}`, 'No certified source projection; no parsing from descriptive text')
    }
    for (const f of ['specialSkills', 'lifeData2', 'attackData2', 'unlockDesc', 'role', 'roleKey', 'missing']) {
      if (own(row, f)) missingTarget(`${t}/${f}`, 'Preserved losslessly in report.rows.raw; existing consumer projection unresolved', `${p}/${f}`, row[f])
    }
    const raceNames = value(row, p, 'races', `${t}/traits`, 'texts')
    const jobNames = value(row, p, 'jobs', `${t}/traits`, 'texts')
    if (raceNames !== undefined && jobNames !== undefined) out.traits = [...raceNames, ...jobNames]
    const membership = []
    let complete = true
    for (const [field, namespace] of [['raceIds', 'race'], ['jobIds', 'job']]) {
      const tokens = csvIds(row?.[field])
      if (tokens === null) {
        complete = false
        issue('INVALID_MEMBERSHIP_LIST', `${p}/${field}`, { present: own(row, field), value: own(row, field) ? copy(row[field]) : null })
        continue
      }
      for (const token of tokens) {
        const target = resolveTrait(namespace, token.number, `${p}/${field}`)
        if (target === null) complete = false
        else membership.push(target)
      }
      report.fields.push({ target: `${t}/traitApiNames`, sourcePointer: `${p}/${field}`,
        state: tokens.length ? 'value' : 'empty-string', sourceValue: copy(row[field]), operation: `${namespace}-numeric-id-join` })
    }
    if (complete) out.traitApiNames = membership
    lookup.units.push(out)
  }
  // The six summons have name/id/key, not hero stats/displayName/chessId.
  // Source H5's price:99 is a helper sentinel, never a certified cost.
  for (const { source: row, pointer: p, out, entry } of summons) {
    const t = `/units/${lookup.units.length}`
    entry.normalizedPointer = t
    put(out, 'apiName', row, p, 'key', `${t}/apiName`, 'id')
    put(out, 'name', row, p, 'name', `${t}/name`, 'text')
    missingTarget(`${t}/sourceNumericId`, 'Exact summons id preserved for joins/report, not a normalized business field', `${p}/id`, row?.id)
    for (const f of ['cost', 'stats', 'ability', 'shopUnit', 'traits', 'traitApiNames']) missingTarget(`${t}/${f}`, 'Absent from summons raw schema; no helper defaults fabricated', p)
    lookup.units.push(out)
  }
  const unitContexts = [...heroes, ...summons]
  const chessIndex = makeIndex(unitContexts, row => {
    const id = row.entry.table === 'summons19' ? row.source?.id : row.source?.chessId
    return idNumber(id) ? id : undefined
  })
  for (const ctx of allTraits) {
    const { source: row, pointer: p, out, entry } = ctx
    const t = `/traits/${lookup.traits.length}`
    entry.normalizedPointer = t
    for (const [to, from] of [['apiName', 'key'], ['name', 'name'], ['desc', 'introduce'], ['en_name', 'searchNames/US/0']]) {
      put(out, to, row, p, from, `${t}/${to}`, to === 'apiName' ? 'id' : 'text')
    }
    const levels = row?.level
    if (!Array.isArray(levels)) issue('INVALID_TRAIT_LEVELS', `${p}/level`, null)
    else {
      out.effects = levels.map((level, index) => {
        const effect = {}, q = `${p}/level/${index}`, dst = `${t}/effects/${index}`
        put(effect, 'minUnits', level, q, 'level', `${dst}/minUnits`, 'number')
        missingTarget(`${dst}/style`, 'Observed per-level style codebook does not resolve conflicting source branch selection; projection deferred', `${q}/levelStyle`, level?.levelStyle)
        for (const f of ['maxUnits', 'variables', 'variable_matches']) missingTarget(`${dst}/${f}`, 'No certified source field')
        return effect
      })
      if (text(out.desc) && levels.every(level => text(level?.levelDesc) && number(level?.level))) {
        out.desc += levels.map(level => `<br>(${level.level}) ${level.levelDesc}`).join('')
        report.fields.push({ target: `${t}/desc`, sourcePointer: `${p}/level`, state: 'derived',
          operation: 'append-source-level-descriptions-in-original-order; no branch selection' })
      }
      const thresholds = levels.map(level => level?.level)
      if (new Set(thresholds).size !== thresholds.length) issue('TRAIT_BRANCH_NOT_FLAT', `${p}/level`, { thresholds })
    }
    if (Array.isArray(row?.heros)) {
      let complete = true
      const units = row.heros.map((numericId, index) => {
        const matches = idNumber(numericId) ? chessIndex.get(numericId) ?? [] : []
        const match = matches.length === 1 && text(matches[0].out.apiName) && matches[0].out.apiName !== '' ? matches[0] : null
        report.edges.push({ kind: 'trait-unit', sourcePointer: `${p}/heros/${index}`, numericId,
          candidates: matches.map(c => ({ pointer: c.pointer, apiName: c.out.apiName })), target: match?.out.apiName ?? null })
        if (match === null) { complete = false; issue('UNRESOLVED_TRAIT_UNIT', `${p}/heros/${index}`, { numericId }); return null }
        const unit = { unit: match.out.apiName }
        if (number(match.source.price)) unit.unit_cost = match.source.price
        return unit
      })
      if (complete) out.units = units
    } else issue('INVALID_TRAIT_MEMBERS', `${p}/heros`, null)
    for (const f of ['icon', 'baseEffects']) missingTarget(`${t}/${f}`, 'No certified source field')
    lookup.traits.push(out)
  }
  for (const ctx of equips) {
    const { source: row, pointer: p, out, entry } = ctx
    const t = `/items/${lookup.items.length}`
    entry.normalizedPointer = t
    for (const [to, from] of [['apiName', 'key'], ['name', 'name'], ['desc', 'effect'], ['en_name', 'searchNames/US/0']]) {
      put(out, to, row, p, from, `${t}/${to}`, to === 'apiName' ? 'id' : 'text')
    }
    if (own(row, 'formula')) {
      const tokens = csvIds(row.formula)
      if (tokens === null || tokens.length === 0) issue('INVALID_OR_EMPTY_FORMULA', `${p}/formula`, copy(row.formula))
      else {
        let complete = true
        const composition = tokens.map(token => {
          const matches = equipIndex.get(token.number) ?? []
          const key = matches.length === 1 && text(matches[0].source?.key) && matches[0].source.key !== '' ? matches[0].source.key : null
          report.edges.push({ kind: 'composition', sourcePointer: `${p}/formula`, token: token.token,
            equipId: token.number, candidates: matches.map(c => c.pointer), target: key })
          if (key === null) { complete = false; issue('UNRESOLVED_FORMULA_COMPONENT', `${p}/formula`, { token: token.token }) }
          return key
        })
        if (complete) out.composition = composition
      }
    } else missingTarget(`${t}/composition`, 'Formula absent; absence is not an empty recipe', `${p}/formula`)
    if (own(row, 'traitId')) {
      const match = text(row.traitId) ? /^(race|job)_(\d+)$/.exec(row.traitId) : null
      const resolved = match && Number.isSafeInteger(Number(match[2])) ? resolveTrait(match[1], Number(match[2]), `${p}/traitId`) : null
      if (resolved !== null) out.associatedTraits = [resolved]
      else issue('UNRESOLVED_ITEM_TRAIT', `${p}/traitId`, copy(row.traitId))
    } else missingTarget(`${t}/associatedTraits`, 'No traitId in source', `${p}/traitId`)
    missingTarget(`${t}/effects`, 'effectAttr is preserved text, not a certified numerical effects object', `${p}/effectAttr`, row?.effectAttr)
    for (const f of ['icon', 'incompatibleTraits', 'tags', 'unique', 'disabled', 'variable_matches']) missingTarget(`${t}/${f}`, 'No certified source field')
    lookup.items.push(out)
  }
  for (const [groupIndex, group] of hexGroups.entries()) {
    report.groupLengths.push(Array.isArray(group) ? group.length : null)
    if (!Array.isArray(group)) { issue('INVALID_HEX_GROUP', `/hexs19/${groupIndex}`, copy(group)); continue }
    for (const ctx of wrapRows(group, `hexs19/${groupIndex}`)) {
      const { source: row, pointer: p, out, entry } = ctx
      const t = `/augments/${lookup.augments.length}`
      entry.normalizedPointer = t
      entry.sourceGroup = groupIndex
      for (const [to, from, kind] of [
        ['apiName', 'hexId', 'id'], ['name', 'name', 'text'], ['desc', 'desc', 'text'],
        ['en_name', 'searchNames/US/0', 'text'], ['tags', 'round', 'texts'], ['texture', 'img', 'text'],
      ]) put(out, to, row, p, from, `${t}/${to}`, kind)
      missingTarget(`${t}/type`, 'Source type is a numeric array; no normalized-type codebook', `${p}/type`, row?.type)
      const rarity = AUGMENT_RARITY_BY_QUALITY[groupIndex]
      if (rarity !== undefined) {
        out.rarity = rarity
        report.fields.push({ target: `${t}/rarity`, sourcePointer: `/hexs19/${groupIndex}`, state: 'derived',
          operation: 'source-consumer-augmentLevel-and-quality-labels', sourceGroupIndex: groupIndex,
          sourceConsumer: { captureId: 'dataTFT/006', sha256: '80a477d6d58c931ae94107c981a31b74324bd4e5a2eb5899eb642c92a2df9723',
            byteSpans: [[755624, 755842], [1226295, 1226389], [1232691, 1232800]] } })
      } else missingTarget(`${t}/rarity`, 'Source consumer quality has no normalized rarity label in the observed codebook', `/hexs19/${groupIndex}`)
      for (const f of ['icon', 'effects', 'associatedTraits', 'unique', 'disabled', 'variable_matches']) missingTarget(`${t}/${f}`, 'No certified source field')
      lookup.augments.push(out)
    }
  }
  for (const kind of ['units', 'items', 'traits', 'augments']) {
    const index = makeIndex(lookup[kind].map((out, i) => ({ out, i })), row => row.out.apiName)
    for (const [apiName, rows] of index) if (rows.length > 1) issue('DUPLICATE_OUTPUT_ID', `/${kind}`, { apiName, indices: rows.map(row => row.i) })
    lookup[kind].forEach((out, i) => {
      if (!text(out.apiName) || out.apiName === '') issue('UNRESOLVED_OUTPUT_ID', `/${kind}/${i}/apiName`, null)
    })
  }
  report.sourceCounts = { heroes: heroes.length, summons: summons.length, items: equips.length,
    races: races.length, jobs: jobs.length, augments: lookup.augments.length }
  report.referenceClosure = auditMetaLookupReferences(lookup, meta)
  report.consumerCompatibility = {
    status: 'not-ready; diagnostic-only',
    blockers: [
      { code: 'SHOP_UNIT_UNKNOWN', pointers: report.rows.filter(r => (r.table === 'heros19' || r.table === 'summons19') && !own(r.raw, 'shopUnit')).map(r => r.pointer) },
      { code: 'TRAIT_STYLE_PROJECTION_DEFERRED', reason: 'Per-level colors/unique condition observed; source branch choice is not resolved', pointers: allTraits.map(r => `${r.pointer}/level`) },
      { code: 'TRAIT_BRANCHES_UNRESOLVED', pointers: report.issues.filter(i => i.code === 'TRAIT_BRANCH_NOT_FLAT').map(i => i.pointer) },
      ...(lookup.augments.some(a => !own(a, 'rarity')) ? [{ code: 'AUGMENT_RARITY_UNMAPPED', count: lookup.augments.filter(a => !own(a, 'rarity')).length }] : []),
      { code: 'ICON_ASSETS_NOT_PACKAGED', reason: 'H5 source URL builder observed; this pure converter does not fetch/package assets or project trait inline SVG' },
      { code: 'BASE_HP_DAMAGE_UNPROVEN', reason: 'Complete source series retained; scalar/star interpretation not certified' },
      { code: 'SOURCE_UNRESOLVED_FIELDS', rows: copy(report.sourceWarnings) },
    ],
    note: 'Not a source qualification, not an eligible flag; do not feed model/producer before independent gates',
  }
  return { lookup, report }
}

export function auditMetaLookupReferences(lookup, meta) {
  const result = { supplied: meta !== null && meta !== undefined, references: [], families: {},
    detailCoverage: null, qualification: 'not-assessed', noBusinessRowsFiltered: true }
  if (!result.supplied) return result
  const indexes = Object.fromEntries(['units', 'items', 'traits', 'augments'].map(kind => [kind,
    makeIndex((lookup[kind] ?? []).map((row, i) => ({ row, i })), c => c.row.apiName)]))
  function family(name, captureId, required) {
    const f = { captureId, required, inputRows: 0, references: [], shapeIssues: [], facets: {} }
    result.families[name] = f
    return f
  }
  function shape(f, pointer, reason) { f.shapeIssues.push({ pointer, reason }) }
  function rows(f, value, pointer) {
    if (!Array.isArray(value)) { shape(f, pointer, 'Expected array'); return [] }
    return value
  }
  function object(f, value, pointer) {
    if (!record(value)) { shape(f, pointer, 'Expected object'); return {} }
    return value
  }
  function facet(f, name) { f.facets[name] = (f.facets[name] ?? 0) + 1 }
  function ref(f, kind, id, pointer, context = {}) {
    const candidates = typeof id === 'string' ? indexes[kind].get(id) ?? [] : []
    const row = { captureId: f.captureId, kind, id: id === undefined ? null : copy(id), pointer, ...context,
      status: !text(id) || id === '' ? 'invalid-id' : candidates.length === 1 ? 'resolved' : candidates.length ? 'conflict' : 'missing',
      candidates: candidates.map(c => `/${kind}/${c.i}`) }
    f.references.push(row)
    result.references.push(row)
  }
  function list(f, kind, value, separator, pointer, context, trim = false, activation = false) {
    if (!text(value)) { shape(f, pointer, 'Expected source ID-list string'); return }
    if (value === '') { shape(f, pointer, 'Empty ID-list string'); return }
    value.split(separator).forEach((rawId, index) => {
      const originalId = trim ? rawId.trim() : rawId
      const id = activation ? originalId.replace(/_\d+$/, '') : originalId
      ref(f, kind, id, pointer, { ...context, tokenIndex: index, originalId })
    })
  }
  let poolIds = []
  if (meta.comps) {
    const source = meta.comps, f = family('pool', source.id, true)
    const table = object(f, source.doc?.results?.data?.cluster_details, '/results/data/cluster_details')
    poolIds = Object.keys(table)
    for (const [compId, rawRow] of Object.entries(table)) {
      const p = `/results/data/cluster_details/${esc(compId)}`
      const row = object(f, rawRow, p)
      f.inputRows++
      list(f, 'units', row.units_string, ',', `${p}/units_string`, { compId, facet: 'units_string' }, true)
      if (own(row, 'traits_string') && row.traits_string !== '') list(f, 'traits', row.traits_string, ',', `${p}/traits_string`, { compId, facet: 'traits_string' }, true, true)
      if (own(row, 'name')) rows(f, row.name, `${p}/name`).forEach((entry, i) => {
        const entryPointer = `${p}/name/${i}`
        if (!record(entry)) { shape(f, entryPointer, 'Expected object'); return }
        facet(f, 'nameRows')
        const kind = entry.type === 'unit' ? 'units' : entry.type === 'trait' ? 'traits' : null
        if (kind === null) { shape(f, `${entryPointer}/type`, 'Expected name entry type unit or trait'); return }
        ref(f, kind, entry.name, `${entryPointer}/name`, { compId, facet: 'name', nameType: entry.type, nameIndex: i })
      })
      for (const key of ['stars', 'stars_4']) if (own(row, key)) {
        rows(f, row[key], `${p}/${key}`).forEach((id, i) => ref(f, 'units', id, `${p}/${key}/${i}`, { compId, facet: key }))
      }
      if (own(row, 'builds')) rows(f, row.builds, `${p}/builds`).forEach((b, i) => {
        ref(f, 'units', b?.unit, `${p}/builds/${i}/unit`, { compId, facet: 'builds.unit' })
        rows(f, b?.buildName, `${p}/builds/${i}/buildName`).forEach((id, j) => ref(f, 'items', id, `${p}/builds/${i}/buildName/${j}`, { compId, facet: 'builds.item' }))
      })
    }
  }
  for (const [name, key, kind] of [['units', 'unit', 'units'], ['items', 'itemName', 'items']]) {
    if (!meta[name]) continue
    const source = meta[name], f = family(name, source.id, false)
    rows(f, source.doc?.results, '/results').forEach((row, i) => {
      f.inputRows++
      ref(f, kind, row?.[key], `/results/${i}/${key}`, { facet: name })
    })
  }
  const collected = []
  if (meta.details !== undefined) {
    if (!Array.isArray(meta.details)) throw new TypeError('Expected captured details array')
    for (const source of meta.details) {
      const f = family(`detail:${source.id}`, source.id, true)
      const r = object(f, source.doc?.results, '/results')
      const compId = (text(r.cluster) || number(r.cluster)) ? String(r.cluster) : null
      if (compId === null) shape(f, '/results/cluster', 'Missing/invalid comp ID')
      else collected.push(compId)
      f.inputRows = 1
      if (source.compId !== undefined && String(source.compId) !== compId) shape(f, '/results/cluster', 'Captured request comp ID mismatch')
      if (own(r, 'positioning')) {
        const positioning = object(f, r.positioning, '/results/positioning')
        const unitMap = object(f, positioning.units, '/results/positioning/units')
        for (const id of Object.keys(unitMap)) {
          facet(f, 'positioningRows')
          ref(f, 'units', id, `/results/positioning/units/${esc(id)}`, { compId, facet: 'positioning' })
        }
      }
      for (const [key, listField] of [['options', 'units_list'], ['early_options', 'unit_list']]) {
        if (!own(r, key)) continue
        for (const [level, sourceRows] of Object.entries(object(f, r[key], `/results/${key}`))) {
          rows(f, sourceRows, `/results/${key}/${esc(level)}`).forEach((row, i) => {
            facet(f, `${key}Rows`)
            list(f, 'units', row?.[listField], '&', `/results/${key}/${esc(level)}/${i}/${listField}`, { compId, facet: key })
            if (key === 'options' && own(row, 'traits_list') && row.traits_list !== '') {
              list(f, 'traits', row.traits_list, '&', `/results/${key}/${esc(level)}/${i}/traits_list`, { compId, facet: 'options.traits' }, false, true)
            }
          })
        }
      }
      if (own(r, 'itemNames')) rows(f, r.itemNames, '/results/itemNames').forEach((row, i) => {
        facet(f, 'itemNamesRows')
        ref(f, 'items', row?.itemNames, `/results/itemNames/${i}/itemNames`, { compId, facet: 'itemNames' })
        rows(f, row?.units, `/results/itemNames/${i}/units`).forEach((u, j) => ref(f, 'units', u?.units, `/results/itemNames/${i}/units/${j}/units`, { compId, facet: 'itemNames.units' }))
      })
      if (own(r, 'builds')) rows(f, r.builds, '/results/builds').forEach((row, i) => {
        facet(f, 'buildsRows')
        ref(f, 'units', row?.unit, `/results/builds/${i}/unit`, { compId, facet: 'builds.unit' })
        rows(f, row?.buildName, `/results/builds/${i}/buildName`).forEach((id, j) => ref(f, 'items', id, `/results/builds/${i}/buildName/${j}`, { compId, facet: 'builds.item' }))
      })
    }
  }
  for (const f of Object.values(result.families)) {
    f.referenceCounts = Object.fromEntries([...new Set(f.references.map(r => r.facet))].map(name => [name, f.references.filter(r => r.facet === name).length]))
    f.unresolved = f.references.filter(r => r.status !== 'resolved')
    f.uniqueIds = Object.fromEntries(['units', 'items', 'traits', 'augments'].map(kind => [kind,
      [...new Set(f.references.filter(r => r.kind === kind && text(r.id)).map(r => r.id))].sort()]))
    f.status = f.shapeIssues.length || f.unresolved.length ? 'unresolved' : 'references-covered-only'
    f.plannedRowsIfSeparatelyQualified = f.required
      ? (f.status === 'unresolved' ? null : f.inputRows)
      : (f.status === 'unresolved' ? 0 : f.inputRows)
    f.action = f.required ? (f.status === 'unresolved' ? 'stop-core-candidate' : 'source-and-consumer-gates-still-required')
      : (f.status === 'unresolved' ? 'whole-family-zero; never filter unresolved rows' : 'source-gate-still-required')
  }
  result.detailCoverage = {
    poolCompIds: poolIds, collectedCompIds: [...new Set(collected)],
    missingCompIds: poolIds.filter(id => !collected.includes(id)),
    unexpectedCompIds: [...new Set(collected)].filter(id => !poolIds.includes(id)),
    duplicateCompIds: [...new Set(collected.filter((id, i) => collected.indexOf(id) !== i))],
    scope: 'captured documents only; no claim of complete 63-detail snapshot',
  }
  return result
}
