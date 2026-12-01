// Collection progress, current equipment and quest progress of one save slot.
// The collection rules mirror the game's own map panel (Content/JavaScript/Library/MapItemCompletionCalc.js).

// Engine names compare case-insensitively, so every lookup goes through a lower-cased key.
const lowerKeys = (obj) => new Map(Object.entries(obj ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
const lowerSet = (list) => new Set((list ?? []).map((s) => String(s).toLowerCase()));

const CATEGORIES = [
  ['weapons', '主武器'],
  ['shaqi', '影之武装'],
  ['accessories', '饰品'],
  ['medicines', '药瓶'],
  ['bells', '铃铛'],
  ['challenges', '挑战'],
  ['hupo', '琥珀'],
  ['heishi', '黑石'],
  ['flowers', '记忆之花'],
];

function buildCollection(doc, game) {
  const inv = doc.Inventory ?? {};
  const cycle = doc.PBZGameSystem?.CycleCount ?? 0;
  const mainWeapons = lowerKeys(inv.MainWeaponInfos);
  const shaqiWeapons = lowerKeys(inv.ShaChiWeaponInfo);
  const accessories = lowerKeys(inv.AccessoryInfos);
  const medicines = lowerKeys(inv.MedicineInfos);
  const inventory = lowerKeys(inv.InventoryInfos);
  const bells = lowerSet(doc.BellManager?.ActivateBellIDs);
  const executed = lowerSet(Object.keys(doc.EventPipeline?.ExecuteNodeGuid ?? {}));
  const actors = lowerSet(Object.keys(doc.LevelActorManager ?? {}));
  const mobDomains = lowerSet(doc.PBZGameSystem?.CompleteAddItemMobDomainNames);

  // "Got in this cycle": the map panel counts an item only when it was acquired in the current cycle.
  const gotNow = (infos, id) => infos.get(id.toLowerCase())?.AcquiredCycle === cycle;
  const anyExecuted = (guids) => (guids ?? []).some((g) => executed.has(g.toLowerCase()));
  const domainDone = (e) =>
    (e.saveGuid && actors.has(e.saveGuid.toLowerCase())) ||
    (e.mobDomain && mobDomains.has(e.mobDomain.toLowerCase())) ||
    anyExecuted(e.guids);

  const c = game.collect;
  const name = (kind, id) => game.items[kind][id]?.zh || id;
  const lists = {
    weapons: c.weapons.map((e) => [name('weapon', e.id), e.map, gotNow(mainWeapons, e.id), `weapon__${e.id}`]),
    shaqi: c.shaqi.map((e) => [name('shaqi', e.id), e.map, gotNow(shaqiWeapons, e.id), `shaqi__${e.id}`]),
    accessories: c.accessories.map((e) => [name('accessory', e.id), e.map, gotNow(accessories, e.id), `accessory__${e.id}`]),
    medicines: c.medicines.map((e) => [name('medicine', e.id), e.map, gotNow(medicines, e.id), `medicine__${e.id}`]),
    bells: c.bells.map((e) => [e.zh || '无名铃铛', e.map, bells.has(e.id.toLowerCase())]),
    challenges: c.challenges.map((e) => [e.kind, e.map, anyExecuted(e.guids)]),
    hupo: c.hupo.map((e) => ['杀气琥珀', e.map, Boolean(domainDone(e))]),
    heishi: c.heishi.map((e) => ['黑石', e.map, Boolean(domainDone(e))]),
    flowers: c.flowers.map((e) => [name('flower', e.id), e.map, gotNow(inventory, e.id)]),
  };
  const cats = CATEGORIES.map(([id, zh]) => ({
    id,
    zh,
    cur: lists[id].filter((e) => e[2]).length,
    total: lists[id].length,
    // [name, mapId, got(0/1), icon name or nothing]
    items: lists[id].map(([n, map, got, icon]) => (icon ? [n, map, got ? 1 : 0, icon] : [n, map, got ? 1 : 0])),
  }));
  return {
    cur: cats.reduce((s, x) => s + x.cur, 0),
    total: cats.reduce((s, x) => s + x.total, 0),
    cats,
  };
}

function buildEquipment(doc, game) {
  const inv = doc.Inventory ?? {};
  const pick = (kind, id, infos, levelOf) => {
    if (!id || id === 'None') return null;
    const key = Object.keys(game.items[kind]).find((k) => k.toLowerCase() === id.toLowerCase()) ?? id;
    const info = lowerKeys(infos).get(id.toLowerCase()) ?? {};
    return { zh: game.items[kind][key]?.zh || id, level: levelOf(info), icon: game.items[kind][key]?.icon ? `${kind}__${key}` : undefined };
  };
  // The save stores a weapon grade as "times upgraded + 1"; the game shows the times upgraded.
  const grade = (v) => (Number.isFinite(v) ? Math.max(0, v - 1) : null);
  const current = (inv.CurrentMainWeaponID ?? '').toLowerCase();
  return {
    weapons: (inv.MainWeapons ?? []).map((id) => {
      const w = pick('weapon', id, inv.MainWeaponInfos, (i) => grade(i.WeaponLevel));
      if (w && id.toLowerCase() === current) w.inHand = true;
      return w;
    }),
    shaqi: (inv.ShaqiWeapons ?? []).map((id) => pick('shaqi', id, inv.ShaChiWeaponInfo, (i) => grade(i.ShaChiWeaponLevel))),
    medicines: [inv.TopMedicine, inv.BottomMedicine].map((id) => {
      const m = pick('medicine', id, inv.MedicineInfos, (i) => i.CurrentLevel ?? null);
      const info = lowerKeys(inv.MedicineInfos).get((id ?? '').toLowerCase());
      if (m && info) m.uses = info.MaxTime ?? null;
      return m;
    }),
    accessories: (inv.AccessoryIDs ?? []).map((id) => pick('accessory', id, inv.AccessoryInfos, (i) => i.CurrentLevel ?? null)),
  };
}

const QUEST_STATE = {
  'EQuestCompletion::QC_Succeded': 'done',
  'EQuestCompletion::QC_Started': 'active',
  'EQuestCompletion::QC_Failed': 'failed',
};
const TYPE_ORDER = ['故事', '迷局', '异闻', '收集'];

function buildQuests(doc, game) {
  const narrative = doc.Narrative ?? {};
  const saved = new Map((narrative.NarrativeSavedQuests ?? []).map((q) => [q.QuestClass.toLowerCase(), q]));
  const tracked = (narrative.TrackedQuestPath ?? '').toLowerCase();
  const list = game.quests.map((q) => {
    const s = saved.get(q.cls.toLowerCase());
    const state = (s && QUEST_STATE[s.QuestCompletion]) || 'none';
    const out = { zh: q.zh, type: q.type, state };
    if (state === 'active') {
      // The current goal: the text of the branch that became active last.
      const active = (s.QuestBranches ?? [])
        .filter((b) => b.BranchType === 'EBranchType::BranchActivating' && q.branches[b.BranchID])
        .sort((a, b) => (b.DirtyTime ?? '').localeCompare(a.DirtyTime ?? ''));
      if (active[0]) out.goal = q.branches[active[0].BranchID];
      out.done = (s.CompletedBranches ?? []).length;
      if (q.cls.toLowerCase() === tracked) out.tracked = true;
    }
    return out;
  });
  const rank = { active: 0, failed: 1, done: 2, none: 3 };
  list.sort((a, b) => rank[a.state] - rank[b.state] || TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type));
  const count = (state) => list.filter((q) => q.state === state).length;
  return { done: count('done'), active: count('active'), failed: count('failed'), none: count('none'), total: list.length, list };
}

export function buildProgress(doc, game) {
  return { collection: buildCollection(doc, game), equipment: buildEquipment(doc, game), quests: buildQuests(doc, game) };
}
