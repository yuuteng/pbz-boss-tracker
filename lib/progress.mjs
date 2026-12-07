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

function buildCollection(doc, game, later) {
  const inv = doc.Inventory ?? {};
  const cycle = doc.PBZGameSystem?.CycleCount ?? 0;
  // Gear that the ending gives arrives after the last save of its cycle. It is only in the slots of the
  // next cycle, where its AcquiredCycle still names this cycle.
  const laterInv = later?.Inventory ?? {};
  const laterGear = new Map(
    ['MainWeaponInfos', 'ShaChiWeaponInfo', 'AccessoryInfos', 'MedicineInfos'].flatMap((k) => [...lowerKeys(laterInv[k])]),
  );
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
  const gotNow = (infos, id) => (infos.get(id.toLowerCase()) ?? laterGear.get(id.toLowerCase()))?.AcquiredCycle === cycle;
  const anyExecuted = (guids) => (guids ?? []).some((g) => executed.has(g.toLowerCase()));
  const domainDone = (e) =>
    (e.saveGuid && actors.has(e.saveGuid.toLowerCase())) ||
    (e.mobDomain && mobDomains.has(e.mobDomain.toLowerCase())) ||
    anyExecuted(e.guids);

  const c = game.collect;
  const name = (kind, id) => game.items[kind][id]?.zh || id;
  // An owned piece of gear also carries its level, for the detail panel.
  const gear = (kind, infos, levelOf) => (e) => {
    const got = gotNow(infos, e.id);
    const level = got ? levelOf(infos.get(e.id.toLowerCase()) ?? laterGear.get(e.id.toLowerCase())) : undefined;
    return [name(kind, e.id), e.map, got, `${kind}__${e.id}`, level];
  };
  const lists = {
    weapons: c.weapons.map(gear('weapon', mainWeapons, (i) => grade(i.WeaponLevel))),
    shaqi: c.shaqi.map(gear('shaqi', shaqiWeapons, (i) => grade(i.ShaChiWeaponLevel))),
    accessories: c.accessories.map(gear('accessory', accessories, (i) => i.CurrentLevel ?? 0)),
    medicines: c.medicines.map(gear('medicine', medicines, (i) => i.CurrentLevel ?? 0)),
    bells: c.bells.map((e) => [e.zh || '无名铃铛', e.map, bells.has(e.id.toLowerCase())]),
    challenges: c.challenges.map((e) => [e.kind, e.map, anyExecuted(e.guids)]),
    hupo: c.hupo.map((e) => ['杀气琥珀', e.map, Boolean(domainDone(e))]),
    heishi: c.heishi.map((e) => ['黑石', e.map, Boolean(domainDone(e))]),
    flowers: c.flowers.map((e) => [(game.items.flower[e.id]?.of ? game.items.flower[e.id].of + ' · ' : '') + name('flower', e.id), e.map, gotNow(inventory, e.id)]),
  };
  const cats = CATEGORIES.map(([id, zh]) => ({
    id,
    zh,
    cur: lists[id].filter((e) => e[2]).length,
    total: lists[id].length,
    // [name, mapId, got(0/1), key of icon and detail, level]; the last two only for gear.
    items: lists[id].map(([n, map, got, key, level]) => {
      const item = [n, map, got ? 1 : 0];
      if (key) item.push(key);
      if (level != null) item.push(level);
      return item;
    }),
  }));
  return {
    cur: cats.reduce((s, x) => s + x.cur, 0),
    total: cats.reduce((s, x) => s + x.total, 0),
    cats,
  };
}

// The save stores the weapon level as the game shows it. A new weapon is level 1 and has no level
// field; each upgrade adds 1 (the upgrade table has 59 steps, so the highest level is 60).
const grade = (v) => (Number.isFinite(v) ? Math.max(1, v) : 1);

function buildEquipment(doc, game) {
  const inv = doc.Inventory ?? {};
  const pick = (kind, id, infos, levelOf) => {
    if (!id || id === 'None') return null;
    const key = Object.keys(game.items[kind]).find((k) => k.toLowerCase() === id.toLowerCase()) ?? id;
    const info = lowerKeys(infos).get(id.toLowerCase()) ?? {};
    return { zh: game.items[kind][key]?.zh || id, level: levelOf(info), key: `${kind}__${key}` };
  };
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

const BRANCH_STATE = { 'EBranchType::BranchCompleted': 2, 'EBranchType::BranchActivating': 1 };
const naturalId = (a, b) => a.localeCompare(b, 'en', { numeric: true });

// Quests that are in the game data but that no flow graph can start: their BeginQuest node is
// missing (DuanZhi, CanCunZhiWu) or is not connected to the start of its graph (FengChe).
const CUT_QUESTS = new Set(['DuanZhi', 'CanCunZhiWu', 'FengChe']);

function buildQuests(doc, game) {
  const narrative = doc.Narrative ?? {};
  const saved = new Map((narrative.NarrativeSavedQuests ?? []).map((q) => [q.QuestClass.toLowerCase(), q]));
  const tracked = (narrative.TrackedQuestPath ?? '').toLowerCase();
  const eventTags = lowerSet(doc.EventPipeline?.GlobalTags);
  const list = game.quests.filter((q) => !CUT_QUESTS.has(q.key)).map((q) => {
    const s = saved.get(q.cls.toLowerCase());
    const state = (s && QUEST_STATE[s.QuestCompletion]) || 'none';
    const branches = new Map((s?.QuestBranches ?? []).map((b) => [b.BranchID, b]));
    // Steps in the order they happened: finished ones by their time, then the current ones, then the
    // rest. Many quests have no fixed order in the game data, so the save times give the real one.
    const steps = q.steps.map((step) => {
      const b = branches.get(step.id);
      const progress = b?.TasksProgress ?? [];
      return {
        id: step.id,
        target: step.target,
        state: BRANCH_STATE[b?.BranchType] ?? 0,
        time: b?.DirtyTime ?? '',
        depth: step.depth,
        // Counted tasks of a step ("find 5"): how many are done, out of how many.
        count: step.tasks ? [progress.filter((v) => v > 0).length, step.tasks] : undefined,
        fail: step.fail,
      };
    });
    steps.sort((a, z) => z.state - a.state || (a.state ? a.time.localeCompare(z.time) : a.depth - z.depth || naturalId(a.id, z.id)));
    const done = steps.filter((x) => x.state === 2).length;
    const out = { key: q.key, zh: q.zh, type: q.type, state };
    if (state !== 'none') {
      // [id, goal text, state (0 not reached, 1 current, 2 done), tasks done, tasks in total]
      out.steps = steps.map((x) => (x.count && x.state === 1 ? [x.id, x.target, x.state, ...x.count] : [x.id, x.target, x.state]));
    } else {
      out.stepCount = steps.length;
    }
    // Steps that an event can end for good, for a quest in any state. `done` says the step was
    // finished (so nothing can be lost any more), `hit` says the event already happened.
    const risks = steps
      .filter((x) => x.fail)
      .map((x) => ({
        id: x.id,
        why: x.fail.why,
        quest: x.fail.quest,
        done: x.state === 2,
        hit: x.fail.tags.some((t) => eventTags.has(t.toLowerCase())),
      }));
    if (risks.length) out.risks = risks;
    if (state === 'active') {
      const current = steps.filter((x) => x.state === 1).sort((a, z) => z.time.localeCompare(a.time))[0];
      if (current) out.goal = current.target;
      out.stage = done + 1;
      if (q.cls.toLowerCase() === tracked) out.tracked = true;
    }
    return out;
  });
  const rank = { active: 0, failed: 1, done: 2, none: 3 };
  list.sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || rank[a.state] - rank[b.state]);
  const count = (state) => list.filter((q) => q.state === state).length;
  return { done: count('done'), active: count('active'), failed: count('failed'), none: count('none'), total: list.length, list };
}

// `later` is a slot of a later cycle, or nothing.
export function buildProgress(doc, game, later) {
  return { collection: buildCollection(doc, game, later), equipment: buildEquipment(doc, game), quests: buildQuests(doc, game) };
}
