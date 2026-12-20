// datatft-extra-fetch.mjs — 用 positions.json（team-builder 解码产物）给 extra 的 dataTFT 阵容补站位与棋盘装备。
// 只写 data/extra/details/datatft/<compId>.json，不跑资格门、不改 data/datatft/。
import fs from "node:fs";
import path from "node:path";

const ROOT = process.env.KIMI_ROOT || "/root/tft-kimi";
const EXTRA = path.join(ROOT, "data", "extra");
const DT = path.join(ROOT, "data", "datatft");
const OUT = path.join(EXTRA, "details", "datatft");
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

const positions = readJson(path.join(DT, "positions.json")).teams ?? {};
const comps = readJson(path.join(EXTRA, "datatft-comps.json"));
fs.mkdirSync(OUT, { recursive: true });

const toPositioning = (entry, unitSet) => {
  const out = [];
  for (const p of entry?.positions || []) {
    if (typeof p.index !== "number") continue;
    const row = Math.floor(p.index / 7), col = p.index % 7;
    if (row < 0 || row > 3) continue;
    if (unitSet && !unitSet.has(p.unitKey)) continue;
    out.push({ unit: p.unitKey, position: (3 - row) * 7 + col + 1 });
  }
  const seen = new Set();
  return out.filter((x) => (seen.has(x.unit + ":" + x.position) ? false : (seen.add(x.unit + ":" + x.position), true)));
};
const toItems = (entry, unitSet) => {
  const by = new Map();
  for (const p of entry?.positions || []) {
    for (const it of p.items || []) {
      const api = it.equipKey;
      if (!api || (unitSet && !unitSet.has(p.unitKey))) continue;
      if (!by.has(api)) by.set(api, { itemNames: api, count: 0, avg: null, units: [] });
      const row = by.get(api); row.count += 1; row.units.push({ units: p.unitKey, count: 1, avg: null });
    }
  }
  return [...by.values()];
};
const toBuilds = (entry, unitSet) => (entry?.positions || [])
  .filter((p) => (p.items || []).length > 0 && (!unitSet || unitSet.has(p.unitKey)))
  .map((p) => ({ unit: p.unitKey, buildName: p.items.map((it) => it.equipKey).filter(Boolean), count: 1, avg: null }));

let ok = 0, miss = 0;
for (const comp of comps) {
  const teamId = String(comp.compId).replace(/^datatft_/, "");
  const entry = positions[teamId];
  const unitSet = new Set(comp.units || []);
  if (!entry) { miss++; console.log("MISS", comp.compId, "no positions entry"); continue; }
  const positioning = toPositioning(entry, unitSet);
  const item = toItems(entry, unitSet);
  const builds = toBuilds(entry, unitSet);
  const detail = {
    id: teamId, units: comp.units || [], traits: comp.traits || [],
    positioning, positioningCandidates: {},
    positioningComplete: positioning.length === (comp.units || []).length,
    final_level: [], item, builds,
    counters: [], options: {}, early_options: {},
    trends: [], game_version: "19.2",
  };
  fs.writeFileSync(path.join(OUT, comp.compId + ".json"), JSON.stringify({ success: true, data: detail }));
  ok++;
  console.log("OK", comp.compId, "pos", positioning.length, "/", (comp.units || []).length, "items", item.length, "builds", builds.length);
}
console.log(JSON.stringify({ ok, miss, out: OUT }));
