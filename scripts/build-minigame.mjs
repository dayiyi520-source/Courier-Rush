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

await build({
  entryPoints: [path.join(root, 'src/minigame/main.ts')],
  bundle: true,
  outfile: path.join(outDir, 'game.js'),
  format: 'iife',
  platform: 'neutral',
  target: 'es2017',
  minify: false,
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

// Native Game Circle button artwork must live in the mini-game package.
fs.copyFileSync(path.join(root, 'public', 'game-club-button.png'), path.join(outDir, 'game-club-button.png'));

const size = fs.statSync(path.join(outDir, 'game.js')).size;
console.log(`[minigame] game.js ${(size / 1024).toFixed(1)} KB`);
console.log(`[minigame] import folder: ${outDir}`);
