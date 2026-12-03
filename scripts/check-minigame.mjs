/**
 * Guards the mini-game boundary.
 *
 * Game code (src/game/*.ts except PlatformAdapter, plus src/minigame/*.ts) must not
 * touch DOM/browser APIs or wx directly: all platform access goes through PlatformAdapter.
 * Run with `npm run check:minigame`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'src');

const files = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (/\.ts$/.test(entry.name)) {
      const rel = path.relative(root, full);
      if (rel === 'src/game/PlatformAdapter.ts') continue;
      if (rel === 'src/App.tsx' || rel === 'src/main.tsx') continue;
      files.push({ full, rel });
    }
  }
};
walk(srcDir);

const checks = [
  { name: 'window.*', re: /(^|[^A-Za-z0-9_$.])window\s*\./m },
  { name: 'document.*', re: /(^|[^A-Za-z0-9_$.])document\s*\./m },
  { name: 'localStorage', re: /\blocalStorage\b/ },
  { name: 'new Image', re: /\bnew\s+Image\b/ },
  { name: 'new AudioContext', re: /\bnew\s+AudioContext\b|webkitAudioContext/ },
  { name: 'navigator.*', re: /(^|[^A-Za-z0-9_$.])navigator\s*\./m },
  { name: 'location.*', re: /(^|[^A-Za-z0-9_$.])location\s*\./m },
  { name: 'requestAnimationFrame(', re: /\brequestAnimationFrame\s*\(/ },
  { name: 'fetch(', re: /\bfetch\s*\(/ },
  { name: 'wx.*', re: /(^|[^A-Za-z0-9_$.])wx\s*\./m },
];

const stripComments = (text) =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '');

let failed = 0;
for (const { full, rel } of files) {
  const raw = fs.readFileSync(full, 'utf8');
  const text = stripComments(raw);
  for (const check of checks) {
    const match = check.re.exec(text);
    if (match) {
      const line = text.slice(0, match.index).split('\n').length;
      console.error(`✗ ${rel}:${line} uses forbidden ${check.name}`);
      failed++;
    }
  }
}

// No .tsx/React component is allowed inside the game or mini-game folders.
for (const dir of ['src/game', 'src/minigame']) {
  const full = path.join(root, dir);
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.tsx')) {
      console.error(`✗ ${dir}/${entry.name}: .tsx is web-only; game UI must be canvas-drawn`);
      failed++;
    }
  }
}

// The mini-game entry must stay independent from the web React app.
const entry = path.join(srcDir, 'minigame', 'main.ts');
const entryText = fs.readFileSync(entry, 'utf8');
if (/from\s+['"].*(react|App|main\.tsx)['"]/.test(entryText)) {
  console.error('✗ src/minigame/main.ts imports a web-only module');
  failed++;
}

if (failed > 0) {
  console.error(`\n${failed} mini-game boundary violation(s). Use PlatformAdapter instead.`);
  process.exit(1);
}
console.log(`✓ mini-game boundary OK (${files.length} files checked)`);
