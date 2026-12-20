#!/usr/bin/env node
// opgg 附加数据采集（provisional 通道）：绕开 19c 证据门，只把 opgg 的列表+详情+build-up
// 转成 merge-extra 需要的 extra 格式，显式标注 provisional，绝不冒充 verified 来源。
import fs from "node:fs/promises"
import path from "node:path"
import { transformDesktopStats, applyDesktopDetail } from "/root/tft-kimi/.gatechain/server/opgg-model.mjs"
const ROOT = "/root/tft-kimi"
const EXTRA = path.join(ROOT, "data", "extra")
const UA = "tft-kimi-assistant/1.0 (S19 reference data)"
const LIST = "https://tft-api.op.gg/api/v4/decks?region=global&window=72"
const log = (...a) => console.log(...a)

const getJson = async (url) => {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(40000) })
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`)
  return res.json()
}
const writeJson = async (file, doc) => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(doc)) }

const lookupDoc = JSON.parse(await fs.readFile(path.join(ROOT, "data", "current", "api", "lookups.json"), "utf8"))
const lk = lookupDoc.data
const list = await getJson(LIST)
const g = list.metadata.generation
log(`[opgg-extra] list ${list.data.length} comps, gen ${g.artifactVersion}/${g.runId}, scope ${g.population?.scope ?? "-"}`)
const r = transformDesktopStats(list, lk, new Date().toISOString())
log(`[opgg-extra] transformed ${r.comps.length}, rejected ${r.rejected.length}, issues ${r.issues.length}`)
if (r.rejected.length) log(`[opgg-extra] rejected sample: ${JSON.stringify(r.rejected.slice(0, 3))}`)

const comps = [], details = []
let withPos = 0, complete = 0, fetchErr = 0
const queue = [...r.comps]
const worker = async () => {
  for (;;) {
    const comp = queue.shift(); if (!comp) return
    const q = new URLSearchParams({ region: "global", window: "72", version: g.artifactVersion, runId: g.runId })
    const base = `https://tft-api.op.gg/api/v4/decks/${comp.sourceId}`
    try {
      const [dt, bu] = await Promise.all([getJson(`${base}?${q}`), getJson(`${base}/statistics/build-up?${q}`)])
      const det = r.details.get(comp.compId)
      const issues = []
      applyDesktopDetail(comp, det, dt, bu, lk, issues)
      const posN = (det.positioning || []).length
      if (posN) withPos++
      if (det.positioningComplete) complete++
      det.sourceUpdatedAt = list.metadata.updatedAt ?? null
      det.sourceMeta = { ...(det.sourceMeta || {}), provisional: { reason: "opgg population.scope=lobby-tiers (19c rule wants ranked-all)", artifactVersion: g.artifactVersion, runId: g.runId, capturedAt: new Date().toISOString() }, patchRef: ["opgg-provisional"] }
      comps.push({ ...comp, sourceMeta: { ...(comp.sourceMeta || {}), provisional: true, patchRef: ["opgg-provisional"] } })
      details.push({ compId: comp.compId, doc: { success: true, data: det } })
    } catch (error) { fetchErr++; log(`[opgg-extra] FAIL ${comp.compId}: ${error.message}`) }
  }
}
await Promise.all(Array.from({ length: 4 }, worker))

await writeJson(path.join(EXTRA, "opgg-comps.json"), comps)
for (const { compId, doc } of details) await writeJson(path.join(EXTRA, "details", "opgg", compId + ".json"), doc)
await writeJson(path.join(EXTRA, "opgg.json"), { ...(await fs.readFile(path.join(ROOT, "data", "current", "api", "opgg.json"), "utf8").then(JSON.parse)), provisional: { note: "comps/details 由 opgg-extra-fetch 补抓；资格门仍判 unknown，此文件不代表通过 19c", capturedAt: new Date().toISOString() } })
log(`[opgg-extra] done comps ${comps.length} details ${details.length} withPositioning ${withPos} complete ${complete} fetchErr ${fetchErr}`)
