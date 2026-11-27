// Phantom Blade Zero boss tracker: reads the local save (read-only) and writes data.js for index.html.
//
// Usage: node update.mjs [path\to\PBZSaveGame.sav]
//
// Save container (PBZS v3): AES-256-GCM sealed blocks holding Oodle-compressed JSON slots.
// The format, the key and the boss catalog come from the MIT-licensed SaveSmith project
// (github.com/gundamff/SaveSmith). This script never writes to the game folder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// The save path is read from save-path.txt (one line, not committed) unless given as an argument.
const SAVE_PATH_FILE = path.join(HERE, 'save-path.txt');
// AES key of Steam build 26266538 and later. After a game update, an "unable to authenticate" error
// means the key changed: take the new one from SaveSmith's crypto/pbzsCrypto.ts.
const KEY = Buffer.from('15a1fe0f55e0eb298e7c9461548351696a2a0700ed2d17ba1f871457e8f93e2d', 'hex');
const OOZ_WASM_SHA256 = 'a4207524a1edee6a67bd8fb3707011adb32a244595149d3ddf86fddedbc32a94';

// Boss fights that the save records but the in-game codex does not list as their own entry.
const EXTRA_BOSSES = {
  // `portrait` names the codex boss whose portrait file this fight borrows.
  BP_Monster_HookMan: {
    zh: '猎杀者：追命', map: 'XiGu', after: 'BP_Monster_YuCong_FirstTime', portrait: 'BP_Monster_HookMan_HorseCartCombat',
  },
  BP_Monster_YuCong: {
    zh: '卅四号.混沌魔偶：“玉琮”', map: 'FuJiZhiLin', after: 'BP_Monster_ChiLian_P2', portrait: 'BP_Monster_YuCong_P1',
  },
};

function unseal(block) {
  if (block.toString('latin1', 0, 4) !== 'PBZS' || block[4] !== 1) throw new Error('bad PBZS block header');
  if (block[5] === 0) return block.subarray(8);
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, block.subarray(8, 20));
  decipher.setAuthTag(block.subarray(20, 36));
  return Buffer.concat([decipher.update(block.subarray(36)), decipher.final()]);
}

async function loadOodle() {
  const dir = path.join(HERE, 'lib', 'ooz');
  const wasm = fs.readFileSync(path.join(dir, 'oozextract_bg.wasm'));
  if (crypto.createHash('sha256').update(wasm).digest('hex') !== OOZ_WASM_SHA256) {
    throw new Error('lib/ooz/oozextract_bg.wasm SHA-256 mismatch');
  }
  const mod = await import(pathToFileURL(path.join(dir, 'oozextract.js')).href);
  await mod.default({ module_or_path: wasm });
  return (data, size) => {
    const extractor = mod.Extractor.new();
    try {
      return Buffer.from(extractor.extract(data, size));
    } finally {
      extractor.free();
    }
  };
}

async function readSlots(savePath) {
  const raw = fs.readFileSync(savePath);
  if (raw.toString('latin1', 0, 4) !== 'PBZS' || raw[4] !== 3) throw new Error('not a PBZS v3 save');
  const count = raw.readUInt16LE(6);
  const dirLen = raw.readUInt32LE(8);
  const dir = unseal(raw.subarray(12, 12 + dirLen));
  const oodle = await loadOodle();
  const slots = {};
  let cur = 12;
  for (let i = 0; i < count; i++) {
    const nameLen = dir.readUInt16LE(cur);
    const name = dir.toString('utf8', cur + 2, cur + 2 + nameLen);
    cur += 2 + nameLen;
    const compression = dir[cur];
    const size = dir.readUInt32LE(cur + 2);
    const offset = dir.readUInt32LE(cur + 6);
    const length = dir.readUInt32LE(cur + 10);
    cur += 14;
    const start = 12 + dirLen + offset;
    const payload = unseal(raw.subarray(start, start + length));
    let plain;
    if (compression === 0) plain = payload;
    else if (compression === 1) plain = zlib.inflateSync(payload);
    else if (compression === 2) plain = oodle(payload, size);
    else throw new Error(`slot ${name}: unknown compression ${compression}`);
    slots[name] = JSON.parse(plain.toString('utf8'));
  }
  return slots;
}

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

const mapOrder = new Map(maps.map((m) => [m.id, m.order]));
bosses.sort((a, b) => (mapOrder.get(a.map) ?? 99) - (mapOrder.get(b.map) ?? 99) || a.order - b.order);

const data = {
  generatedAt: new Date().toISOString(),
  latest: slotInfos[0] ?? null,
  slots: slotInfos,
  maps: maps.filter((m) => bosses.some((b) => b.map === m.id)),
  bosses,
};
// Leave data.js untouched when only the timestamp would change, so a repeated run is a no-op.
const dataPath = path.join(HERE, 'data.js');
const render = (d) => `window.PBZ_DATA = ${JSON.stringify(d, null, 1)};\n`;
const previous = fs.existsSync(dataPath) ? fs.readFileSync(dataPath, 'utf8').replace(/\r\n/g, '\n') : '';
const previousStamp = previous.match(/"generatedAt": "([^"]+)"/)?.[1];
const unchanged = previousStamp !== undefined && previous === render({ ...data, generatedAt: previousStamp });
if (!unchanged) fs.writeFileSync(dataPath, render(data));

const counted = bosses.filter((b) => b.counted);
const defeated = counted.filter((b) => b.noRecord || Object.values(b.records).some((r) => r.kills > 0)).length;
console.log(`OK: ${defeated}/${counted.length} bosses defeated. Latest save ${data.latest?.savedAt}. ${unchanged ? 'No change in data.js' : 'Wrote data.js'}`);
