// Builds the game catalog from data tables that were exported to JSON beforehand (CUE4Parse export of
// the local game install).
//
// Usage: node tools/build-catalog.mjs <exportDir>
//   <exportDir>\tables\*_<TableName>.json   exported packages (DT_MapItemData, DT_WeaponData, ...)
//   <exportDir>\quests\*_PBZQuest_<Dir>_<Name>.json   exported quest blueprints
//   <exportDir>\loc-zh.json                 zh-Hans text table { Default: { key: text } }
// Writes:
//   catalog/gameData.json   names, collectible lists, quest steps (in the repository)
//   details.js              long texts for the detail panels (not in the repository, like icons/)
//   <exportDir>\icons.tsv   texture object path <TAB> output name, input of the texture export
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const exportDir = process.argv[2];
if (!exportDir) throw new Error('usage: node tools/build-catalog.mjs <exportDir>');
const tableDir = path.join(exportDir, 'tables');
const questDir = path.join(exportDir, 'quests');
const loc = JSON.parse(fs.readFileSync(path.join(exportDir, 'loc-zh.json'), 'utf8')).Default;

function table(name) {
  const file = fs.readdirSync(tableDir).find((f) => f.endsWith(`_${name}.json`));
  if (!file) throw new Error(`table ${name} not found in ${tableDir}`);
  return JSON.parse(fs.readFileSync(path.join(tableDir, file), 'utf8'))[0];
}
// Game text holds rich-text tags such as <Character_Yellow_Decorator2>...</>.
// "{之一|之二|之三}" lists the wording of each rank of one effect.
const ranks = (s) => s.replace(/\{([^{}]*\|[^{}]*)\}/g, (_, list) => list.split('|').join(' / '));
const clean = (s) => ranks((s ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim());
const raw = (t) => (t?.Key ? (loc[t.Key] ?? '') : '');
const text = (t) => clean(raw(t));
const asset = (a) => a?.AssetPathName || '';
const tail = (enumValue) => String(enumValue ?? '').split('::').pop();

// Rich text to the small HTML subset the page shows: <b> for highlighted words, <kbd> for an input.
const INPUTS = {
  LightAttack: '轻攻击', HeavyAttack: '重攻击', SpecialAttack: '特殊攻击', ShaChiAttack: '影之武装', Execution: '处决',
  ChangeWeapon: '切换武器', ChangeShaChiWeapon: '切换影之武装', Dash: '冲刺', Sprint: '疾跑', Dodge: '闪避',
  Deflect: '格挡', Stance: '架势', Jump: '跳跃', Lock: '锁定', Interaction: '互动', Crouch: '潜行',
  TopMedicine: '药瓶（上）', BottomMedicine: '药瓶（下）', SpecialMove: '特殊移动', Move: '移动',
};
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function rich(source) {
  let out = '';
  let open = false;
  for (const part of String(source ?? '').split(/(<[^>]*>)/)) {
    if (!part.startsWith('<')) {
      out += escapeHtml(part);
      continue;
    }
    const input = part.match(/^<InputAction id="([^"]+)"/);
    if (input) out += `<kbd>${escapeHtml(INPUTS[input[1]] ?? input[1])}</kbd>`;
    else if (/^<(Niagara|img) /.test(part)) out += '◆';
    // A number the game fills in at run time.
    else if (/^<dtv /.test(part)) out += ' N ';
    else if (part === '</>') {
      if (open) out += '</b>';
      open = false;
    } else if (/^<[A-Za-z_0-9]+>$/.test(part) && !open) {
      out += '<b>';
      open = true;
    }
  }
  if (open) out += '</b>';
  out = ranks(out);
  return out.replace(/\r?\n/g, '<br>').replace(/(<br>\s*){3,}/g, '<br><br>').trim();
}
const richText = (t) => rich(raw(t));

const icons = [];
function icon(kind, id, ...candidates) {
  const objectPath = candidates.map(asset).find(Boolean);
  if (objectPath) icons.push(`${objectPath}\t${kind}__${id}`);
  return Boolean(objectPath);
}

// Plain labels of this page for the type fields (the tables hold no display name for them).
const WEAPON_TYPES = { Blade: '单手兵刃', DoubleBlade: '双持兵刃', GreatBlade: '重型兵刃' };
const ACCESSORY_TYPES = { Attack: '攻击类', Support: '辅助类', Survival: '生存类' };
const MEDICINE_TYPES = { Health: '回复类', Functional: '功能类' };
const abilities = (list) =>
  (list ?? []).map((a) => [text(a.WeaponTitle), richText(a.WeaponDesc)]).filter(([, desc]) => desc);
const attributes = (list) =>
  (list ?? []).map((a) => [text(a.GEDescription), Math.round(a.DefaultValue)]).filter(([label]) => label);
// Effects that an upgrade level unlocks: [level, title, text]. A new weapon is level 1, so step i of
// the upgrade table leads to level i + 2 (the game's own keys agree: "..._5" is step 3).
const unlocks = (levels) =>
  (levels ?? []).flatMap((lv, i) =>
    (lv.GEDatas ?? [])
      .map((g) => [i + 2, text(g.WeaponTitle), richText(g.FlowLocText)])
      .filter(([, title, desc]) => title || desc));

// ---- items ----
const items = { weapon: {}, shaqi: {}, accessory: {}, medicine: {}, flower: {} };
const detailItems = {};
for (const r of Object.values(table('DT_WeaponData').Rows)) {
  items.weapon[r.ItemId] = { zh: text(r.WeaponName), icon: icon('weapon', r.ItemId, r.RenderIcon, r.White, r.Icon) };
  detailItems[`weapon__${r.ItemId}`] = {
    kind: '主武器',
    type: WEAPON_TYPES[tail(r.WeaponType)] ?? '',
    intro: text(r.Simple),
    lore: richText(r.EquipDescription),
    attrs: attributes(r.UIAttributeDatas),
    mult: (r.WeaponUpLevelDatas ?? []).map((lv) => lv.AttackMultipliers),
    abilities: abilities(r.WeaponAbilityDesc),
    unlocks: unlocks(r.WeaponUpLevelDatas),
    soul: (r.WeaponSnapSoulData?.GameplayEffectDatas ?? [])
      .map((g) => [text(g.WeaponTitle), richText(g.FlowLocText)])
      .filter(([title, desc]) => title || desc),
  };
}
for (const r of Object.values(table('DT_ShaqiWeaponData').Rows)) {
  items.shaqi[r.ItemId] = { zh: text(r.WeaponName), icon: icon('shaqi', r.ItemId, r.RenderIcon, r.WhiteIcon, r.Icon) };
  detailItems[`shaqi__${r.ItemId}`] = {
    kind: '影之武装',
    intro: text(r.SimpleDesc),
    lore: richText(r.EquipDescription),
    attrs: attributes(r.UIAttributeDatas),
    mult: (r.ShaChiWeaponUpLevelData ?? []).map((lv) => lv.AttackMultipliers).filter((v) => v != null),
    abilities: abilities(r.WeaponAbilityDesc),
    unlocks: unlocks(r.ShaChiWeaponUpLevelData),
  };
}
for (const r of Object.values(table('DT_Accessory').Rows)) {
  items.accessory[r.ItemId] = { zh: text(r.AccessoryName), icon: icon('accessory', r.ItemId, r.HighPrecisionTexture, r.Icon) };
  detailItems[`accessory__${r.ItemId}`] = {
    kind: '饰品',
    type: ACCESSORY_TYPES[tail(r.AccessoryType)] ?? '',
    intro: text(r.ShortIntroduction),
    lore: richText(r.IPDesc),
    effect: richText(r.AccessoryDesc),
    // Effect text after each polish level: [level, name, text].
    levels: (r.AccessoryLevelDatas ?? []).map((lv, i) => [
      i + 1,
      text(lv.AccessoryName),
      (lv.GEData ?? []).map((g) => richText(g.FlowLocText)).filter(Boolean).join('<br>'),
    ]),
  };
}
for (const r of Object.values(table('DT_MedicineTable').Rows)) {
  items.medicine[r.ItemId] = {
    zh: text(r.Name),
    icon: icon('medicine', r.ItemId, r.HighPrecisionTexture, r.SmallRenderIcon, r.SoftTexture),
  };
  detailItems[`medicine__${r.ItemId}`] = {
    kind: '药瓶',
    type: MEDICINE_TYPES[tail(r.UseMedicineType)] ?? '',
    intro: text(r.ShortIntroduction),
    lore: richText(r.Desc),
    effect: (r.AbilityDesc ?? []).map(richText).filter(Boolean).join('<br>'),
    uses: r.DefaultMedicineData?.UseTimes ?? null,
    // After each upgrade: [level, uses, effect text].
    levels: (r.MedicineLevelData ?? []).map((lv, i) => [i + 1, lv.UseTimes ?? null, richText(lv.UseItemDataPath?.EffectDesc)]),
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
  const known = items[ITEM_KIND[kind]];
  return known ? (Object.keys(known).find((k) => k.toLowerCase() === id.toLowerCase()) ?? id) : id;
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
    // The name of the whole flower a petal belongs to.
    const whole = inventoryById.get(row.IntegrationItemID);
    if (whole && text(whole.ItemName)) items.flower[f.ItemId].of = text(whole.ItemName);
  }
}
for (const b of collect.bells) if (loc[b.id]) b.zh = clean(loc[b.id]);

// ---- quests ----
// A quest is a graph: a state offers branches, a finished branch leads to the next state.
// `depth` is the distance of a branch from the start state, which gives the stage number.
const QUEST_TYPES = { Main: '故事', Branch: '迷局', Simple: '异闻', Collect: '收集', Quest_Branchline: '异闻' };
// A step with FailedTags is lost when one of these event tags is set. The wording is this page's own
// reading of the tag names; a tag that is not listed here is shown by its name.
const FAIL_REASONS = {
  'pz.后街.进入': '进入庞镇后街',
  'ljc.水井.进入': '进入陆家村的水井',
  'quest.一个不留.营地变怪': '血色森林的飞贼营地变成怪物（任务「一个不留」的后续）',
  'pz.不灭侠胆.任务失败': '触发条件不明（游戏数据里只有一个失败标记）',
};
const objectName = (ref) => (ref?.ObjectName ?? '').replace(/'$/, '').split('.').pop();
function questSteps(dir, name) {
  const file = fs.readdirSync(questDir).find((f) => f.endsWith(`_PBZQuest_${dir}_${name}.json`));
  if (!file) return null;
  const exports = JSON.parse(fs.readFileSync(path.join(questDir, file), 'utf8'));
  const byName = (type) => new Map(exports.filter((e) => e.Type === type).map((e) => [e.Name, e.Properties ?? {}]));
  const states = byName('PBZQuestState');
  const branches = byName('PBZQuestBranch');
  const depthOf = new Map();
  const start = objectName(exports.find((e) => e.Type === 'Quest')?.Properties?.QuestStartState);
  const queue = start ? [[start, 0]] : [];
  const visited = new Set();
  while (queue.length) {
    const [stateName, depth] = queue.shift();
    if (visited.has(stateName)) continue;
    visited.add(stateName);
    for (const ref of states.get(stateName)?.Branches ?? []) {
      const branchName = objectName(ref);
      if (!depthOf.has(branchName)) depthOf.set(branchName, depth);
      const next = objectName(branches.get(branchName)?.DestinationState);
      if (next) queue.push([next, depth + 1]);
    }
  }
  const cls = exports.find((e) => e.Name?.startsWith('Default__'))?.Properties ?? {};
  const steps = [...branches]
    .map(([branchName, p]) => ({
      id: p.ID ?? branchName,
      depth: depthOf.get(branchName) ?? 99,
      target: text(p.FlowLocTarget),
      desc: richText(p.FlowLocDesc),
      tasks: p.bNeedCount ? (p.QuestTasks ?? []).length : 0,
      fail: (p.FailedTags ?? []).length
        ? { tags: p.FailedTags, why: p.FailedTags.map((t) => FAIL_REASONS[t] ?? `事件「${t}」`).join('，或'), quest: Boolean(p.bBranchFailedDueToQuestFailed) }
        : undefined,
    }))
    .filter((s) => s.target)
    .sort((a, b) => a.depth - b.depth);
  return { sub: text(cls.FlowLocTextQuestDesc), steps };
}
const quests = [];
const detailQuests = {};
for (const r of Object.values(table('DT_QuestText').Rows)) {
  const cls = asset(r.QuestClass);
  const m = cls.match(/^\/Game\/PBZstory\/PBZQuest\/([^/]+)\/([^/.]+)\./);
  if (!m || !QUEST_TYPES[m[1]]) continue;
  // A quest without a name in the text table is unused content.
  if (!text(r.QuestName)) continue;
  const graph = questSteps(m[1], m[2]);
  let steps = (graph?.steps ?? []).map(({ id, depth, target, tasks, fail }) => ({ id, depth, target, tasks, fail }));
  if (!steps.length) {
    // No blueprint export: fall back to the goal texts of the text table, in table order.
    steps = r.BranchTargetTexts.map((b, i) => ({ id: b.Key, depth: i, target: text(b.Value), tasks: 0 })).filter((s) => s.target);
  }
  quests.push({ key: m[2], cls, type: QUEST_TYPES[m[1]], zh: text(r.QuestName), steps });
  detailQuests[m[2]] = {
    sub: graph?.sub ?? '',
    steps: Object.fromEntries((graph?.steps ?? []).filter((s) => s.desc).map((s) => [s.id, s.desc])),
  };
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
const root = path.join(HERE, '..');
fs.writeFileSync(path.join(root, 'catalog', 'gameData.json'), JSON.stringify(out, null, 1) + '\n');
fs.writeFileSync(path.join(root, 'details.js'), `window.PBZ_DETAIL = ${JSON.stringify({ items: detailItems, quests: detailQuests })};\n`);
fs.writeFileSync(path.join(exportDir, 'icons.tsv'), icons.join('\n') + '\n');
const n = (k) => collect[k].length;
console.log(
  `weapons ${n('weapons')} shaqi ${n('shaqi')} accessories ${n('accessories')} medicines ${n('medicines')} ` +
    `bells ${n('bells')} challenges ${n('challenges')} hupo ${n('hupo')} heishi ${n('heishi')} flowers ${n('flowers')} ` +
    `total ${Object.keys(collect).reduce((s, k) => s + n(k), 0)}; quests ${quests.length}; icons ${icons.length}; ` +
    `details ${Object.keys(detailItems).length} items`,
);
