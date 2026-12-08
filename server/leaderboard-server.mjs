/**
 * Minimal real leaderboard server for Courier Rush.
 *
 * Run: node server/leaderboard-server.mjs
 * Endpoints:
 *   GET  /api/health
 *   GET  /api/leaderboard?tab=earnings|tower|single|clean|intact&limit=20
 *   POST /api/leaderboard/submit
 *
 * Data is persisted to server/data/leaderboard.json (gitignored).
 * For production put this behind HTTPS, keep the submit validation, and
 * replace the JSON file with a real database.
 */
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT || 8787);
const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(root, 'data');
const dataFile = path.join(dataDir, 'leaderboard.json');
const festivalFile = path.join(dataDir, 'festivals.json');
const challengeFile = path.join(dataDir, 'challenges.json');
const TABS = new Set(['earnings', 'tower', 'single', 'clean', 'intact']);
const FESTIVALS = new Set(['spring_festival', 'mid_autumn', 'double_eleven', 'rainy_tarp', 'winter_warm']);
const CHALLENGE_MODES = new Set(['daily', 'endless', 'city']);
const CITY_IDS = [
  'sh', 'bj', 'gz', 'sz', 'cd', 'cq', 'hz', 'wh',
  'tj', 'sjz', 'ty', 'hhht', 'sy', 'cc', 'heb',
  'nj', 'hf', 'fz', 'nc', 'jn', 'zz', 'cs',
  'nn', 'hk', 'gy', 'km', 'ls', 'xa', 'lz',
  'xn', 'yc', 'wlmq', 'hkg', 'mo', 'tb',
];

fs.mkdirSync(dataDir, { recursive: true });

function todayKey() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function load() {
  try {
    return JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  } catch {
    return {};
  }
}

function save(data) {
  const tmp = `${dataFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, dataFile);
}

function loadFestivals() {
  try {
    return JSON.parse(fs.readFileSync(festivalFile, 'utf8'));
  } catch {
    return {};
  }
}

function saveFestivals(data) {
  const tmp = `${festivalFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, festivalFile);
}

function loadChallenges() {
  try {
    return JSON.parse(fs.readFileSync(challengeFile, 'utf8'));
  } catch {
    return { daily: {}, endless: {}, city: {} };
  }
}

function saveChallenges(data) {
  const tmp = `${challengeFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, challengeFile);
}

const clampNumber = (value, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
};

const app = express();
app.use(express.json({ limit: '16kb' }));
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, date: todayKey() });
});

app.get('/api/leaderboard', (req, res) => {
  const tab = String(req.query.tab || 'earnings');
  if (!TABS.has(tab)) return res.status(400).json({ error: 'invalid tab' });
  const limit = clampNumber(req.query.limit ?? 20, 1, 50);
  const date = todayKey();
  const data = load();
  const day = data[date] || {};
  const entries = Object.values(day)
    .sort((a, b) => (b[tab] ?? 0) - (a[tab] ?? 0) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
    .slice(0, limit)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
  res.json({ date, tab, entries });
});

app.get('/api/city/leaderboard', (_req, res) => {
  const date = todayKey();
  const data = load();
  const day = data[date] || {};
  const cityBuckets = {};
  for (const cid of CITY_IDS) {
    cityBuckets[cid] = {
      cityId: cid,
      score: 0,
      riders: 0,
      topRider: '',
      topScore: 0,
      topStreak: 0,
    };
  }
  for (const entry of Object.values(day)) {
    const cid = CITY_IDS.includes(entry.cityId) ? entry.cityId : 'sh';
    const bucket = cityBuckets[cid];
    const cityBest = Number(entry.cityBestScore ?? 0);
    const bestStreak = Number(entry.cityBestStreak ?? 0);
    const riderScore =
      Number(entry.earnings ?? 0) +
      Number(entry.tower ?? 0) * 60 +
      cityBest +
      bestStreak * 120;
    bucket.score += riderScore;
    bucket.riders += 1;
    if (bestStreak > bucket.topStreak) {
      bucket.topStreak = bestStreak;
    }
    if (riderScore > bucket.topScore) {
      bucket.topScore = riderScore;
      bucket.topRider = entry.name || '老街骑手';
    }
  }
  const entries = Object.values(cityBuckets)
    .sort((a, b) => b.score - a.score)
    .map((item, idx) => ({ ...item, rank: idx + 1 }));
  res.json({ date, entries });
});

app.get('/api/percentile', (req, res) => {
  const tab = String(req.query.tab || 'earnings');
  if (!TABS.has(tab)) return res.status(400).json({ error: 'invalid tab' });
  const score = clampNumber(req.query.score ?? 0, 0, 1000000);
  const date = todayKey();
  const data = load();
  const day = data[date] || {};
  const values = Object.values(day).map((entry) => Number(entry[tab] ?? 0));
  const total = values.length;
  if (total === 0) {
    return res.json({ date, tab, total: 0, rank: null, percentile: null });
  }
  const beaten = values.filter((value) => value < score).length;
  const better = values.filter((value) => value > score).length;
  const rank = better + 1;
  res.json({
    date,
    tab,
    total,
    rank,
    percentile: Math.round((beaten / total) * 100),
  });
});

app.post('/api/leaderboard/submit', (req, res) => {
  const body = req.body ?? {};
  const playerId = String(body.playerId || '').slice(0, 64);
  if (!playerId) return res.status(400).json({ error: 'playerId required' });
  const name = String(body.name || '匿名骑手').slice(0, 16).replace(/[<>&]/g, '');
  const cityId = CITY_IDS.includes(String(body.cityId || '')) ? String(body.cityId) : 'sh';
  const date = todayKey();
  const data = load();
  const day = data[date] || {};
  const prev = day[playerId] || {};

  const entry = {
    playerId,
    name,
    cityId,
    level: clampNumber(body.level ?? 1, 1, 99),
    title: String(body.title || '实习小骑手').slice(0, 24),
    earnings: Math.max(prev.earnings ?? 0, clampNumber(body.earnings ?? 0, 0, 1000000)),
    tower: Math.max(prev.tower ?? 0, clampNumber(body.tower ?? 0, 0, 99)),
    single: Math.max(prev.single ?? 0, clampNumber(body.single ?? 0, 0, 1000000)),
    clean: Math.max(prev.clean ?? 0, clampNumber(body.clean ?? 0, 0, 10000)),
    intact: Math.max(prev.intact ?? 0, clampNumber(body.intact ?? 0, 0, 10000)),
    badge: Math.max(prev.badge ?? 0, clampNumber(body.badge ?? 0, 0, 3)),
    cityBestScore: Math.max(prev.cityBestScore ?? 0, clampNumber(body.cityBestScore ?? 0, 0, 1000000)),
    cityStreak: clampNumber(body.cityStreak ?? prev.cityStreak ?? 0, 0, 999),
    cityBestStreak: Math.max(prev.cityBestStreak ?? 0, clampNumber(body.cityBestStreak ?? 0, 0, 999)),
    updatedAt: Date.now(),
  };
  day[playerId] = entry;
  data[date] = day;
  save(data);

  const sorted = Object.values(day).sort(
    (a, b) => (b.earnings ?? 0) - (a.earnings ?? 0) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0)
  );
  const rank = sorted.findIndex((e) => e.playerId === playerId) + 1;
  res.json({ ok: true, date, rank, entry });
});

app.get('/api/festival/leaderboard', (req, res) => {
  const festivalId = String(req.query.festivalId || '');
  if (!FESTIVALS.has(festivalId)) return res.status(400).json({ error: 'invalid festivalId' });
  const limit = clampNumber(req.query.limit ?? 20, 1, 50);
  const all = loadFestivals();
  const board = all[festivalId] || {};
  const entries = Object.values(board)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
    .slice(0, limit)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
  res.json({ festivalId, entries });
});

app.post('/api/festival/submit', (req, res) => {
  const body = req.body ?? {};
  const festivalId = String(body.festivalId || '');
  if (!FESTIVALS.has(festivalId)) return res.status(400).json({ error: 'invalid festivalId' });
  const playerId = String(body.playerId || '').slice(0, 64);
  if (!playerId) return res.status(400).json({ error: 'playerId required' });
  const name = String(body.name || '匿名骑手').slice(0, 16).replace(/[<>&]/g, '');
  const all = loadFestivals();
  const board = all[festivalId] || {};
  const prev = board[playerId] || {};
  const entry = {
    playerId,
    name,
    level: clampNumber(body.level ?? 1, 1, 99),
    title: String(body.title || '实习小骑手').slice(0, 24),
    score: Math.max(prev.score ?? 0, clampNumber(body.score ?? 0, 0, 1000000)),
    updatedAt: Date.now(),
  };
  board[playerId] = entry;
  all[festivalId] = board;
  saveFestivals(all);
  const sorted = Object.values(board).sort(
    (a, b) => (b.score ?? 0) - (a.score ?? 0) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0)
  );
  const rank = sorted.findIndex((e) => e.playerId === playerId) + 1;
  res.json({ ok: true, festivalId, rank, entry });
});

app.get('/api/challenge/leaderboard', (req, res) => {
  const mode = String(req.query.mode || 'daily');
  if (!CHALLENGE_MODES.has(mode)) return res.status(400).json({ error: 'invalid mode' });
  const limit = clampNumber(req.query.limit ?? 20, 1, 50);
  const date = todayKey();
  const all = loadChallenges();
  const board = mode === 'daily' || mode === 'city' ? all[mode]?.[date] || {} : all.endless || {};
  const entries = Object.values(board)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
    .slice(0, limit)
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
  res.json({ mode, date, entries });
});

app.get('/api/challenge/percentile', (req, res) => {
  const mode = String(req.query.mode || 'endless');
  if (!CHALLENGE_MODES.has(mode)) return res.status(400).json({ error: 'invalid mode' });
  const score = clampNumber(req.query.score ?? 0, 0, 1000000);
  const date = todayKey();
  const data = loadChallenges();
  const board = mode === 'daily' || mode === 'city' ? data[mode]?.[date] || {} : data[mode] || {};
  const values = Object.values(board).map((entry) => Number(entry.score ?? 0));
  const total = values.length;
  if (total === 0) {
    return res.json({ mode, total: 0, rank: null, percentile: null });
  }
  const better = values.filter((value) => value > score).length;
  const beaten = values.filter((value) => value < score).length;
  res.json({
    mode,
    total,
    rank: better + 1,
    percentile: Math.round((beaten / total) * 100),
  });
});

app.post('/api/challenge/submit', (req, res) => {
  const body = req.body ?? {};
  const mode = String(body.mode || '');
  if (!CHALLENGE_MODES.has(mode)) return res.status(400).json({ error: 'invalid mode' });
  const playerId = String(body.playerId || '').slice(0, 64);
  if (!playerId) return res.status(400).json({ error: 'playerId required' });
  const name = String(body.name || '匿名骑手').slice(0, 16).replace(/[<>&]/g, '');
  const cityId = CITY_IDS.includes(String(body.cityId || '')) ? String(body.cityId) : 'sh';
  const date = todayKey();
  const all = loadChallenges();
  if (mode === 'daily' || mode === 'city') {
    if (!all[mode]) all[mode] = {};
    if (!all[mode][date]) all[mode][date] = {};
  } else if (!all.endless) {
    all.endless = {};
  }
  const board = mode === 'daily' || mode === 'city' ? all[mode][date] : all.endless;
  const prev = board[playerId] || {};
  const nextStreak = clampNumber(body.streak ?? prev.streak ?? 0, 0, 999);
  const nextBestStreak = Math.max(
    prev.bestStreak ?? 0,
    nextStreak,
    clampNumber(body.bestStreak ?? 0, 0, 999)
  );
  board[playerId] = {
    playerId,
    name,
    cityId,
    level: clampNumber(body.level ?? 1, 1, 99),
    title: String(body.title || '实习小骑手').slice(0, 24),
    score: Math.max(prev.score ?? 0, clampNumber(body.score ?? 0, 0, 1000000)),
    streak: nextStreak,
    bestStreak: nextBestStreak,
    tier: clampNumber(body.tier ?? prev.tier ?? 1, 1, 3),
    updatedAt: Date.now(),
  };
  saveChallenges(all);
  const sorted = Object.values(board).sort(
    (a, b) =>
      (b.score ?? 0) - (a.score ?? 0) ||
      (b.bestStreak ?? 0) - (a.bestStreak ?? 0) ||
      (a.updatedAt ?? 0) - (b.updatedAt ?? 0)
  );
  const rank = sorted.findIndex((e) => e.playerId === playerId) + 1;
  res.json({ ok: true, mode, date, rank, entry: board[playerId] });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[leaderboard] http://127.0.0.1:${PORT}`);
  console.log(`[leaderboard] data: ${dataFile}`);
});
