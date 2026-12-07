// Phantom Blade Zero boss tracker: reads the local save (read-only) and writes data.js for index.html.
//
// Usage: node update.mjs [path\to\PBZSaveGame.sav]
//
// Save container (PBZS v3): AES-256-GCM sealed blocks holding Oodle-compressed JSON slots.
// The format, the key and the boss catalog come from the MIT-licensed SaveSmith project
// (github.com/gundamff/SaveSmith). This script never writes to the game folder.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSlots } from './lib/save.mjs';
import { buildProgress } from './lib/progress.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// The save path is read from save-path.txt (one line, not committed) unless given as an argument.
const SAVE_PATH_FILE = path.join(HERE, 'save-path.txt');
// Boss fights that the save records but the in-game codex does not list as their own entry.
const EXTRA_BOSSES = {
  // `portrait` names the codex boss whose portrait file this fight borrows.
  BP_Monster_HookMan: {
    zh: '猎杀者：追命', map: 'XiGu', after: 'BP_Monster_YuCong_FirstTime', portrait: 'BP_Monster_HookMan_HorseCartCombat',
  },
  BP_Monster_YuCong: {
    zh: '卅四号.混沌魔偶：“玉琮”', map: 'FuJiZhiLin', after: 'BP_Monster_ChiLian_P2', portrait: 'BP_Monster_YuCong_P1',
  },
  // Boss version of the codex elite 铁面; the codex has no boss entry for it.
  BP_Monster_IronMaskMan_Boss: {
    zh: '铁面', map: 'DengDingShanDao', after: 'BP_Monster_JadeMaskMan',
  },
};

// Records are keyed "<cycle>_<difficulty>" in a save slot and "<difficulty>" (with a Cycle field)
// in the account-wide __Advanced__ slot. Merge both into "<cycle>_<difficulty>".
function mergeRecords(target, bossRecord) {
  for (const [bossId, boss] of Object.entries(bossRecord ?? {})) {
    for (const [rawKey, rec] of Object.entries(boss?.Records ?? {})) {
      const key = rawKey.includes('_') ? rawKey : `${rec.Cycle ?? 0}_${rawKey}`;
      const into = ((target[bossId] ??= {})[key] ??= { attempts: 0, kills: 0, bestMs: null });
      into.attempts = Math.max(into.attempts, rec.AttemptCount ?? 0);
      into.kills = Math.max(into.kills, rec.KillCount ?? 0);
      if (Number.isFinite(rec.BestTimeMs) && (into.bestMs === null || rec.BestTimeMs < into.bestMs)) {
        into.bestMs = rec.BestTimeMs;
      }
    }
  }
}

const savePath =
  process.argv[2] ?? (fs.existsSync(SAVE_PATH_FILE) ? fs.readFileSync(SAVE_PATH_FILE, 'utf8').trim() : '');
if (!savePath) {
  console.error('No save path. Pass it as an argument or put it in save-path.txt.');
  process.exit(1);
}
const slots = await readSlots(savePath);

const records = {};
const slotInfos = [];
for (const [name, doc] of Object.entries(slots)) {
  mergeRecords(records, doc.BossRecord);
  const sys = doc.PBZGameSystem;
  if (!sys) continue;
  slotInfos.push({
    name,
    savedAt: sys.DateTimeString ?? '',
    playSeconds: sys.HasGameTime ?? 0,
    difficulty: sys.DifficultModeByte ?? null,
    cycle: sys.CycleCount ?? 0,
    level: sys.CurrentLevelName ?? '',
    deaths: doc.PBZDeathMeta?.DiedTimes ?? 0,
    dust: doc.Player?.Dust ?? null,
    remainingDays: doc.Player?.RemainingDays ?? null,
  });
}
slotInfos.sort((a, b) => b.savedAt.localeCompare(a.savedAt) || b.playSeconds - a.playSeconds);

const maps = JSON.parse(fs.readFileSync(path.join(HERE, 'catalog', 'codexMaps.json'), 'utf8')).maps;
const enemies = JSON.parse(fs.readFileSync(path.join(HERE, 'catalog', 'codexEnemies.json'), 'utf8')).enemies;
const enemyById = new Map(enemies.map((e) => [e.id, e]));

const bosses = enemies
  .filter((e) => e.isBoss)
  .map((e) => ({ id: e.id, zh: e.zh, map: e.ownMapId, order: e.displayOrder, counted: true, records: records[e.id] ?? {} }));

// Fights with a record that the boss list does not cover (phase-one entries, elites, future bosses).
for (const [id, recs] of Object.entries(records)) {
  if (bosses.some((b) => b.id === id)) continue;
  const extra = EXTRA_BOSSES[id];
  const codex = enemyById.get(id);
  const anchor = extra && bosses.find((b) => b.id === extra.after);
  bosses.push({
    id,
    zh: extra?.zh ?? codex?.zh ?? id.replace('BP_Monster_', ''),
    map: extra?.map ?? codex?.ownMapId ?? 'Unknown',
    order: anchor ? anchor.order + 0.5 : (codex?.displayOrder ?? 999),
    counted: false,
    portrait: extra?.portrait,
    records: recs,
  });
}

// The game writes no BossRecord for a tutorial fight. When the account-wide codex lists such a boss as
// discovered, mark it so the page counts it as defeated and shows "-" for the missing numbers.
const discovered = new Set(
  (slots.__Advanced__?.Codex?.DiscoveredEnemies ?? []).map((p) => p.split('.').pop().replace(/_C$/, '')),
);
for (const b of bosses) {
  if (b.id.endsWith('_Tutorial') && discovered.has(b.id) && Object.keys(b.records).length === 0) b.noRecord = true;
}

// A fight the story ends without a kill. With all five ribbons, 沐小葵's second phase stops at 25% health
// and her guards take over, so the game records the attempt and never a kill. The tag proves that ending.
const STORY_WINS = { BP_Monster_MuXiaoKui_P2: 'ljc.沐小葵.最终形态击杀' };
const allTags = new Set(Object.values(slots).flatMap((doc) => doc.EventPipeline?.GlobalTags ?? []));
for (const b of bosses) {
  const tag = STORY_WINS[b.id];
  if (tag && allTags.has(tag) && !Object.values(b.records).some((r) => r.kills > 0)) b.storyWin = true;
}

const mapOrder = new Map(maps.map((m) => [m.id, m.order]));
bosses.sort((a, b) => (mapOrder.get(a.map) ?? 99) - (mapOrder.get(b.map) ?? 99) || a.order - b.order);

// Collection, equipment and quests come from the newest slot of the first cycle: a new cycle starts
// with an empty world, and the page keeps the finished one. Boss records above are account-wide.
const game = JSON.parse(fs.readFileSync(path.join(HERE, 'catalog', 'gameData.json'), 'utf8'));
const shown = slotInfos.find((x) => x.cycle === 0) ?? slotInfos[0] ?? null;
const laterSlot = slotInfos.find((x) => shown && x.cycle > shown.cycle);
const progress = shown ? buildProgress(slots[shown.name], game, laterSlot && slots[laterSlot.name]) : {};
// Names for every map id the page shows; the codex names win over the map table names.
// The key order is the region order of the page: codex order first, then the rest of the map table.
const mapNames = Object.fromEntries(maps.map((m) => [m.id, m.zh]));
for (const [id, m] of Object.entries(game.maps)) mapNames[id] ??= m.zh;

const data = {
  generatedAt: new Date().toISOString(),
  latest: slotInfos[0] ?? null,
  // The slot that the collection, equipment and quests are read from.
  shown,
  slots: slotInfos,
  maps: maps.filter((m) => bosses.some((b) => b.map === m.id)),
  mapNames,
  bosses,
  ...progress,
};
// Leave data.js untouched when only the timestamp would change, so a repeated run is a no-op.
const dataPath = path.join(HERE, 'data.js');
const render = (d) => `window.PBZ_DATA = ${JSON.stringify(d, null, 1)};\n`;
const previous = fs.existsSync(dataPath) ? fs.readFileSync(dataPath, 'utf8').replace(/\r\n/g, '\n') : '';
const previousStamp = previous.match(/"generatedAt": "([^"]+)"/)?.[1];
const unchanged = previousStamp !== undefined && previous === render({ ...data, generatedAt: previousStamp });
if (!unchanged) fs.writeFileSync(dataPath, render(data));

const counted = bosses.filter((b) => b.counted);
const defeated = counted.filter((b) => b.noRecord || b.storyWin || Object.values(b.records).some((r) => r.kills > 0)).length;
const col = data.collection;
const quests = data.quests;
if (col) console.log(`Collection ${col.cur}/${col.total}: ${col.cats.map((x) => `${x.zh} ${x.cur}/${x.total}`).join(', ')}`);
if (quests) console.log(`Quests: ${quests.done} done, ${quests.active} active, ${quests.failed} failed, ${quests.none} not started`);
console.log(`OK: ${defeated}/${counted.length} bosses defeated. Latest save ${data.latest?.savedAt}. ${unchanged ? 'No change in data.js' : 'Wrote data.js'}`);
