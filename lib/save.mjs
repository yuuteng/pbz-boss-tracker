// Reads a Phantom Blade Zero save (PBZS v3: AES-256-GCM sealed blocks holding Oodle-compressed JSON
// slots) and returns { slotName: parsed JSON }. Read-only. The format and the key come from the
// MIT-licensed SaveSmith project (github.com/gundamff/SaveSmith).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// AES key of Steam build 26266538 and later. After a game update, an "unable to authenticate" error
// means the key changed: take the new one from SaveSmith's crypto/pbzsCrypto.ts.
const KEY = Buffer.from('15a1fe0f55e0eb298e7c9461548351696a2a0700ed2d17ba1f871457e8f93e2d', 'hex');
const OOZ_WASM_SHA256 = 'a4207524a1edee6a67bd8fb3707011adb32a244595149d3ddf86fddedbc32a94';

function unseal(block) {
  if (block.toString('latin1', 0, 4) !== 'PBZS' || block[4] !== 1) throw new Error('bad PBZS block header');
  if (block[5] === 0) return block.subarray(8);
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, block.subarray(8, 20));
  decipher.setAuthTag(block.subarray(20, 36));
  return Buffer.concat([decipher.update(block.subarray(36)), decipher.final()]);
}

async function loadOodle() {
  const dir = path.join(HERE, 'ooz');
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

export async function readSlots(savePath) {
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
