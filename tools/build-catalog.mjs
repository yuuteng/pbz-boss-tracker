// Builds catalog/gameData.json (names, collectible lists, quests) and an icon list from game data tables
// that were exported to JSON beforehand (CUE4Parse export of the local game install).
//
// Usage: node tools/build-catalog.mjs <exportDir>
//   <exportDir>\tables\*_<TableName>.json   exported packages (DT_MapItemData, DT_WeaponData, ...)
//   <exportDir>\loc-zh.json                 zh-Hans text table { Default: { key: text } }
// Writes catalog/gameData.json and <exportDir>\icons.tsv (texture object path <TAB> output name).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const exportDir = process.argv[2];
if (!exportDir) throw new Error('usage: node tools/build-catalog.mjs <exportDir>');
const tableDir = path.join(exportDir, 'tables');
const loc = JSON.parse(fs.readFileSync(path.join(exportDir, 'loc-zh.json'), 'utf8')).Default;

function table(name) {
  const file = fs.readdirSync(tableDir).find((f) => f.endsWith(`_${name}.json`));
  if (!file) throw new Error(`table ${name} not found in ${tableDir}`);
  return JSON.parse(fs.readFileSync(path.join(tableDir, file), 'utf8'))[0];
}
// Game text holds rich-text tags such as <Character_Yellow_Decorator2>...</>.
const clean = (s) => (s ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const text = (t) => clean(t?.Key ? (loc[t.Key] ?? '') : '');
const asset = (a) => a?.AssetPathName || '';

const icons = [];
function icon(kind, id, ...candidates) {
  const objectPath = candidates.map(asset).find(Boolean);
  if (objectPath) icons.push(`${objectPath}\t${kind}__${id}`);
  return Boolean(objectPath);
}

// ---- items ----
const items = { weapon: {}, shaqi: {}, accessory: {}, medicine: {}, flower: {} };
for (const r of Object.values(table('DT_WeaponData').Rows)) {
  items.weapon[r.ItemId] = { zh: text(r.WeaponName), icon: icon('weapon', r.ItemId, r.RenderIcon, r.White, r.Icon) };
}
for (const r of Object.values(table('DT_ShaqiWeaponData').Rows)) {
  items.shaqi[r.ItemId] = { zh: text(r.WeaponName), icon: icon('shaqi', r.ItemId, r.RenderIcon, r.WhiteIcon, r.Icon) };
}
for (const r of Object.values(table('DT_Accessory').Rows)) {
  items.accessory[r.ItemId] = {
    zh: text(r.AccessoryName),
    icon: icon('accessory', r.ItemId, r.HighPrecisionTexture, r.Icon),
  };
}
for (const r of Object.values(table('DT_MedicineTable').Rows)) {
  items.medicine[r.ItemId] = {
    zh: text(r.Name),
    icon: icon('medicine', r.ItemId, r.HighPrecisionTexture, r.SmallRenderIcon, r.SoftTexture),
  };
}
const inventory = Object.values(table('DT_InventoryData').Rows);
const petalCount = {};
for (const r of inventory) {
  if (r.ItemType === 'EItemTypes::MemoryFlowerPetal') {
    petalCount[r.IntegrationItemID] = (petalCount[r.IntegrationItemID] ?? 0) + 1;
  }
}
const inventoryById = new Map(inventory.map((r) => [r.ItemId, r]));

// ---- collectibles: mirrors the game script Content/JavaScript/Library/MapItemCompletionCalc.js ----
const EXCLUDED_MAPS = ['test', 'huanshushi', 'xuesesenlin'];
const collect = {
  bells: [], weapons: [], shaqi: [], accessories: [], medicines: [], challenges: [], hupo: [], heishi: [], flowers: [],
};
const seen = { bells: new Set(), weapons: new Set(), shaqi: new Set(), accessories: new Set(), medicines: new Set() };
// IDs are engine names (case-insensitive); the map data spells some of them in another case than the item tables.
const ITEM_KIND = { weapons: 'weapon', shaqi: 'shaqi', accessories: 'accessory', medicines: 'medicine' };
const canonical = (kind, id) => {
  const table = items[ITEM_KIND[kind]];
  return table ? (Object.keys(table).find((k) => k.toLowerCase() === id.toLowerCase()) ?? id) : id;
};
const unique = (kind, rawId, map) => {
  const id = canonical(kind, rawId);
  if (seen[kind].has(id.toLowerCase())) return;
  seen[kind].add(id.toLowerCase());
  collect[kind].push({ id, map });
};
const domain = (e, map) => ({
  map,
  saveGuid: e.SaveGuidString !== 'None' ? e.SaveGuidString : undefined,
  mobDomain: e.MobDomainName !== 'None' ? e.MobDomainName : undefined,
  guids: e.NodeGuids.length ? e.NodeGuids : undefined,
});
const CHALLENGE_FIELDS = [['RongShu', '榕树之心'], ['LongZhu', '龙柱'], ['DaoCaoRen', '稻草人']];
for (const { Key: mapId, Value: m } of table('DT_MapItemData').Properties.MapItemDatas) {
  if (EXCLUDED_MAPS.includes(mapId.toLowerCase())) continue;
  for (const b of m.BellDatas) unique('bells', b.BellID, mapId);
  // The in-game map panel counts every weapon here. (The end-of-run total leaves out ZiMingJian.)
  for (const w of m.WeaponItemDatas) unique('weapons', w.WeaponID, mapId);
  for (const w of m.ShaChiWeaponItemDatas) unique('shaqi', w.WeaponID, mapId);
  for (const a of m.AccessoryItemDatas) unique('accessories', a.AccessoryID, mapId);
  for (const d of m.MedicineItemDatas) unique('medicines', d.MedicineID, mapId);
  for (const [field, kind] of CHALLENGE_FIELDS) {
    for (const c of m[field]) collect.challenges.push({ kind, map: mapId, guids: c.NodeGuids });
  }
  for (const e of m.HupoItemData) collect.hupo.push(domain(e, mapId));
  for (const e of m.HeiShiItemData) collect.heishi.push(domain(e, mapId));
  for (const f of m.MemoryFlowerData) {
    const row = inventoryById.get(f.ItemId);
    if (!row) continue;
    // A whole flower with several petals is not counted; each petal is its own entry.
    if (row.ItemType === 'EItemTypes::MemoryFlower' && (petalCount[f.ItemId] ?? 0) > 1) continue;
    collect.flowers.push({ id: f.ItemId, map: mapId });
    items.flower[f.ItemId] = { zh: text(row.ItemName) || text(row.Subhead) };
  }
}
for (const b of collect.bells) if (loc[b.id]) b.zh = clean(loc[b.id]);

// ---- quests ----
const QUEST_TYPES = { Main: '故事', Branch: '迷局', Simple: '异闻', Collect: '收集', Quest_Branchline: '异闻' };
const quests = [];
for (const r of Object.values(table('DT_QuestText').Rows)) {
  const cls = asset(r.QuestClass);
  const m = cls.match(/^\/Game\/PBZstory\/PBZQuest\/([^/]+)\/([^/.]+)\./);
  if (!m || !QUEST_TYPES[m[1]]) continue;
  const branches = {};
  for (const b of r.BranchTargetTexts) {
    const t = text(b.Value);
    if (t) branches[b.Key] = t;
  }
  // A quest without a name in the text table is unused content.
  if (text(r.QuestName)) quests.push({ cls, type: QUEST_TYPES[m[1]], zh: text(r.QuestName), branches });
}

// ---- maps ----
const maps = {};
for (const r of Object.values(table('DT_MapData').Rows)) maps[r.MapID] = { zh: text(r.MapName), order: r.MapOrder };

const out = {
  buildNote: 'Derived from the game data tables of the local install (see tools/build-catalog.mjs).',
  maps,
  items,
  collect,
  quests,
};
fs.writeFileSync(path.join(HERE, '..', 'catalog', 'gameData.json'), JSON.stringify(out, null, 1) + '\n');
fs.writeFileSync(path.join(exportDir, 'icons.tsv'), icons.join('\n') + '\n');
const n = (k) => collect[k].length;
console.log(
  `weapons ${n('weapons')} shaqi ${n('shaqi')} accessories ${n('accessories')} medicines ${n('medicines')} ` +
    `bells ${n('bells')} challenges ${n('challenges')} hupo ${n('hupo')} heishi ${n('heishi')} flowers ${n('flowers')} ` +
    `total ${Object.keys(collect).reduce((s, k) => s + n(k), 0)}; quests ${quests.length}; icons ${icons.length}`,
);
