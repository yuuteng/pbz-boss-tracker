# 影之刃零 · 首领战绩

A personal boss-record page for *Phantom Blade Zero*, built from a local save file: which bosses are defeated, on which difficulty, how many attempts and the best time. It also shows the collection progress (the same count as the in-game map panel), the current equipment and the quest progress of the newest save slot.

Unofficial fan project. Not affiliated with S-GAME. It contains no game artwork.

## How it works

- `update.mjs` reads `PBZSaveGame.sav` (read-only), decrypts it, and writes `data.js`.
- `index.html` shows `data.js`. It is a static page with no build step.
- `更新数据.bat` runs the update, deploys `dist/` to Cloudflare with `wrangler deploy`, then commits and pushes `data.js`.
- `lib/progress.mjs` computes collection, equipment and quests from the newest slot and `catalog/gameData.json`.
- `tools/build-catalog.mjs` rebuilds `catalog/gameData.json` from game data tables exported to JSON (needed again only after a game update).
- Optional item icons: the page shows `icons/<kind>__<id>.webp` when the file exists. The folder is not in this repository.
- Optional portraits: the page shows `portraits/<bossId>.webp` when the file exists and falls back to a calligraphy character when it does not. The folder is not in this repository.

## Setup

1. Install Node.js 18 or later.
2. Create `save-path.txt` next to `update.mjs`, holding the full path of your `PBZSaveGame.sav` on one line. It is in `ProjectPBZ\Saved\SaveGames\Steam\<id>\` inside the game folder.
3. Run `node update.mjs`, then open `index.html`.

## Credits

The save format (PBZS v3), the key and the boss catalog in `catalog/` come from [SaveSmith](https://github.com/gundamff/SaveSmith) (MIT, see `catalog/SaveSmith-LICENSE.txt`). The Oodle decoder in `lib/ooz/` is the oozextract 0.5.7 WASM build (MIT).
