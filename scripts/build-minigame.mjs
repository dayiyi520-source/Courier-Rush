/**
 * Builds the importable WeChat Mini Game project into dist-minigame/.
 * - bundles src/minigame/main.ts (GameCore + art + platform) into game.js
 * - copies game.json / project.config.json from minigame-shell/
 *
 * Import dist-minigame/ in WeChat DevTools (project type: 小游戏).
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist-minigame');
const shellDir = path.join(root, 'minigame-shell');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

const isDebugBuild = process.env.MINIGAME_DEBUG === '1';

await build({
  entryPoints: [path.join(root, 'src/minigame/main.ts')],
  bundle: true,
  outfile: path.join(outDir, 'game.js'),
  format: 'iife',
  platform: 'neutral',
  target: 'es2017',
  minify: !isDebugBuild,
  drop: isDebugBuild ? [] : ['debugger'],
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'info',
  define: { 'process.env.NODE_ENV': '"production"' },
});

for (const file of ['game.json', 'project.config.json']) {
  fs.copyFileSync(path.join(shellDir, file), path.join(outDir, file));
}

const privateCfgSrc = path.join(shellDir, 'project.private.config.json');
const privateCfgDest = path.join(outDir, 'project.private.config.json');
if (fs.existsSync(privateCfgSrc)) {
  fs.copyFileSync(privateCfgSrc, privateCfgDest);
} else {
  fs.writeFileSync(
    privateCfgDest,
    JSON.stringify(
      {
        description:
          'Courier Rush private compile config; empty condition avoids app.json startup-page errors',
        compileType: 'game',
        setting: {
          compileHotReLoad: true,
          urlCheck: false,
        },
        condition: {},
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
}

// Native Game Circle button & official MP Sun Code artwork must live in the mini-game package.
fs.copyFileSync(path.join(root, 'public', 'game-club-button.png'), path.join(outDir, 'game-club-button.png'));
const mpQrSrc = path.join(root, 'public', 'mp-qrcode.png');
if (fs.existsSync(mpQrSrc)) {
  fs.copyFileSync(mpQrSrc, path.join(outDir, 'mp-qrcode.png'));
}

// Cloud functions are deployed separately from the MP IDE, but the source must
// sit next to the imported project so cloudfunctionRoot resolves. They are tiny
// JS/JSON files and do not count toward the WeChat runtime package in practice.
const cloudSrc = path.join(root, 'cloudfunctions');
if (fs.existsSync(cloudSrc)) {
  fs.cpSync(cloudSrc, path.join(outDir, 'cloudfunctions'), { recursive: true });
}

function calcDirBytes(dir, skip = new Set()) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? calcDirBytes(full, skip) : fs.statSync(full).size;
  }
  return total;
}

const gameJsSize = fs.statSync(path.join(outDir, 'game.js')).size;
const totalPkgBytes = calcDirBytes(outDir, new Set(['cloudfunctions']));
const wxMainPkgLimitBytes = 4 * 1024 * 1024;
const pctOfLimit = ((totalPkgBytes / wxMainPkgLimitBytes) * 100).toFixed(1);
console.log(
  `[minigame] game.js ${(gameJsSize / 1024).toFixed(1)} KB (${isDebugBuild ? 'debug' : 'minified'})`
);
console.log(
  `[minigame] package total ${(totalPkgBytes / 1024).toFixed(1)} KB / 4096 KB (${pctOfLimit}% of WeChat main package cap)`
);
if (totalPkgBytes > 3500 * 1024) {
  console.warn('[minigame] WARNING: package size is approaching the 4MB WeChat main package limit!');
}
console.log(`[minigame] import folder: ${outDir}`);
