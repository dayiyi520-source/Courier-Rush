/**
 * Courier Rush aggregated leaderboard cloud function.
 * Routes all 9 HTTP endpoints through a single `action` parameter.
 * Identity is derived from wx-server-sdk OPENID (never trust client playerId for auth).
 */
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const TABS = new Set(['earnings', 'tower', 'single', 'clean', 'intact']);
const CITY_IDS = ['sh', 'bj', 'gz', 'sz', 'cd', 'cq', 'hz', 'wh', 'tj', 'sjz', 'ty', 'hhht', 'sy'];
const CHALLENGE_MODES = new Set(['daily', 'endless', 'city']);
const FESTIVALS = new Set(['spring_festival', 'mid_autumn', 'double_eleven', 'rainy_tarp', 'winter_warm']);
const MAX_LIMIT = 50;

function clamp(n, min, max) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
}
function safeName(v) {
  return String(v || '匿名骑手').slice(0, 16).replace(/[<>&]/g, '');
}
function safeTitle(v) {
  return String(v || '实习小骑手').slice(0, 24);
}
function todayKey() {
  // Beijing time (UTC+8) date key, matches server-side todayKey().
  const d = new Date(Date.now() + 8 * 3600000);
  return d.toISOString().slice(0, 10);
}
function limitOf(v) {
  return clamp(v ?? 20, 1, MAX_LIMIT);
}

async function getCollection(name) {
  try {
    return await db.collection(name).get();
  } catch (e) {
    // Collection not created yet -> treat as empty instead of failing the whole request.
    if (e && (e.errCode === -502005 || /collection not exist/i.test(e.errMsg || ''))) return { data: [] };
    throw e;
  }
}

async function listScores(date, playerField) {
  const res = await getCollection('scores');
  return res.data.filter((e) => (playerField ? e.date === date : true));
}

exports.main = async (event = {}) => {
  const { OPENID } = cloud.getWXContext();
  const action = String(event.action || '');
  try {
    switch (action) {
      // ---------- main leaderboard ----------
      case 'getLeaderboard': {
        const tab = TABS.has(event.tab) ? event.tab : 'earnings';
        const date = todayKey();
        const rows = (await listScores(date, true))
          .filter((e) => e.date === date)
          .sort((a, b) => (b[tab] ?? 0) - (a[tab] ?? 0) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
          .slice(0, limitOf(event.limit))
          .map((e, i) => ({ ...e, rank: i + 1 }));
        return { date, tab, entries: rows };
      }
      case 'submitLeaderboard': {
        if (!OPENID) return { ok: false, error: 'no openid' };
        const date = todayKey();
        const q = await db.collection('scores').where({ openid: OPENID, date }).limit(1).get();
        const prev = q.data[0] || {};
        const entry = {
          openid: OPENID,
          // Auth identity is OPENID (used in where clauses); playerId is the
          // client-side random id echoed back so `isPlayer` highlighting works.
          playerId: String(event.playerId || OPENID).slice(0, 64),
          date,
          name: safeName(event.name),
          cityId: CITY_IDS.includes(String(event.cityId || '')) ? String(event.cityId) : 'sh',
          level: clamp(event.level ?? 1, 1, 99),
          title: safeTitle(event.title),
          earnings: Math.max(prev.earnings ?? 0, clamp(event.earnings ?? 0, 0, 1000000)),
          tower: Math.max(prev.tower ?? 0, clamp(event.tower ?? 0, 0, 99)),
          single: Math.max(prev.single ?? 0, clamp(event.single ?? 0, 0, 1000000)),
          clean: Math.max(prev.clean ?? 0, clamp(event.clean ?? 0, 0, 10000)),
          intact: Math.max(prev.intact ?? 0, clamp(event.intact ?? 0, 0, 10000)),
          badge: Math.max(prev.badge ?? 0, clamp(event.badge ?? 0, 0, 3)),
          cityBestScore: Math.max(prev.cityBestScore ?? 0, clamp(event.cityBestScore ?? 0, 0, 1000000)),
          cityStreak: clamp(event.cityStreak ?? prev.cityStreak ?? 0, 0, 999),
          cityBestStreak: Math.max(prev.cityBestStreak ?? 0, clamp(event.cityBestStreak ?? 0, 0, 999)),
          updatedAt: Date.now(),
        };
        if (prev._id) await db.collection('scores').doc(prev._id).update({ data: entry });
        else await db.collection('scores').add({ data: entry });
        const all = (await db.collection('scores').where({ date }).get()).data;
        const rank = all
          .sort((a, b) => (b.earnings ?? 0) - (a.earnings ?? 0) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
          .findIndex((e) => e._id === (prev._id || entry._id)) + 1;
        return { ok: true, date, rank, entry };
      }
      case 'getPercentile': {
        const tab = TABS.has(event.tab) ? event.tab : 'earnings';
        const score = clamp(event.score ?? 0, 0, 1000000);
        const date = todayKey();
        const rows = (await db.collection('scores').where({ date }).get()).data;
        const values = rows.map((e) => Number(e[tab] ?? 0));
        const total = values.length;
        if (!total) return { date, tab, total: 0, rank: null, percentile: null };
        const beaten = values.filter((v) => v < score).length;
        const rank = values.filter((v) => v > score).length + 1;
        return { date, tab, total, rank, percentile: Math.round((beaten / total) * 100) };
      }

      // ---------- city leaderboard ----------
      case 'getCityLeaderboard': {
        const date = todayKey();
        const rows = (await db.collection('scores').where({ date }).get()).data;
        const buckets = {};
        for (const cid of CITY_IDS) {
          buckets[cid] = { cityId: cid, score: 0, riders: 0, topRider: '', topScore: 0, topStreak: 0 };
        }
        for (const e of rows) {
          const cid = CITY_IDS.includes(e.cityId) ? e.cityId : 'sh';
          const b = buckets[cid];
          const riderScore =
            Number(e.earnings ?? 0) + Number(e.tower ?? 0) * 60 +
            Number(e.cityBestScore ?? 0) + Number(e.cityBestStreak ?? 0) * 120;
          b.score += riderScore;
          b.riders += 1;
          if (Number(e.cityBestStreak ?? 0) > b.topStreak) b.topStreak = Number(e.cityBestStreak);
          if (riderScore > b.topScore) {
            b.topScore = riderScore;
            b.topRider = e.name || '老街骑手';
          }
        }
        const entries = Object.values(buckets).sort((a, b) => b.score - a.score).map((e, i) => ({ ...e, rank: i + 1 }));
        return { date, entries };
      }

      // ---------- challenge leaderboard (daily / endless / city) ----------
      case 'getChallengeLeaderboard': {
        const mode = CHALLENGE_MODES.has(event.mode) ? event.mode : 'daily';
        const date = todayKey();
        let rows;
        if (mode === 'daily' || mode === 'city') {
          rows = (await db.collection('challenge_scores').where({ mode, date }).get()).data;
        } else {
          rows = (await db.collection('challenge_scores').where({ mode }).get()).data;
        }
        const entries = rows
          .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (b.bestStreak ?? 0) - (a.bestStreak ?? 0) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
          .slice(0, limitOf(event.limit))
          .map((e, i) => ({ ...e, rank: i + 1 }));
        return { mode, date, entries };
      }
      case 'submitChallenge': {
        if (!OPENID) return { ok: false };
        const mode = CHALLENGE_MODES.has(event.mode) ? event.mode : 'daily';
        const date = todayKey();
        const where = mode === 'daily' || mode === 'city'
          ? { openid: OPENID, mode, date }
          : { openid: OPENID, mode };
        const q = await db.collection('challenge_scores').where(where).limit(1).get();
        const prev = q.data[0] || {};
        const nextStreak = clamp(event.streak ?? prev.streak ?? 0, 0, 999);
        const entry = {
          openid: OPENID,
          playerId: String(event.playerId || OPENID).slice(0, 64),
          mode,
          date,
          name: safeName(event.name),
          cityId: CITY_IDS.includes(String(event.cityId || '')) ? String(event.cityId) : 'sh',
          level: clamp(event.level ?? 1, 1, 99),
          title: safeTitle(event.title),
          score: Math.max(prev.score ?? 0, clamp(event.score ?? 0, 0, 1000000)),
          streak: nextStreak,
          bestStreak: Math.max(prev.bestStreak ?? 0, nextStreak, clamp(event.bestStreak ?? 0, 0, 999)),
          tier: clamp(event.tier ?? prev.tier ?? 1, 1, 3),
          updatedAt: Date.now(),
        };
        if (prev._id) await db.collection('challenge_scores').doc(prev._id).update({ data: entry });
        else await db.collection('challenge_scores').add({ data: entry });
        return { ok: true, mode, date, entry };
      }
      case 'getChallengePercentile': {
        const mode = CHALLENGE_MODES.has(event.mode) ? event.mode : 'endless';
        const score = clamp(event.score ?? 0, 0, 1000000);
        const date = todayKey();
        const where = mode === 'daily' || mode === 'city' ? { mode, date } : { mode };
        const rows = (await db.collection('challenge_scores').where(where).get()).data;
        const values = rows.map((e) => Number(e.score ?? 0));
        const total = values.length;
        if (!total) return { mode, total: 0, rank: null, percentile: null };
        const beaten = values.filter((v) => v < score).length;
        return {
          mode,
          total,
          rank: values.filter((v) => v > score).length + 1,
          percentile: Math.round((beaten / total) * 100),
        };
      }

      // ---------- festival leaderboard ----------
      case 'getFestivalLeaderboard': {
        const festivalId = FESTIVALS.has(event.festivalId) ? event.festivalId : '';
        if (!festivalId) return { festivalId, entries: [] };
        const rows = (await db.collection('festival_scores').where({ festivalId }).get()).data;
        const entries = rows
          .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (a.updatedAt ?? 0) - (b.updatedAt ?? 0))
          .slice(0, limitOf(event.limit))
          .map((e, i) => ({ ...e, rank: i + 1 }));
        return { festivalId, entries };
      }
      case 'submitFestival': {
        if (!OPENID) return { ok: false };
        const festivalId = FESTIVALS.has(event.festivalId) ? event.festivalId : '';
        if (!festivalId) return { ok: false, error: 'invalid festivalId' };
        const q = await db.collection('festival_scores').where({ openid: OPENID, festivalId }).limit(1).get();
        const prev = q.data[0] || {};
        const entry = {
          openid: OPENID,
          playerId: String(event.playerId || OPENID).slice(0, 64),
          festivalId,
          name: safeName(event.name),
          level: clamp(event.level ?? 1, 1, 99),
          title: safeTitle(event.title),
          score: Math.max(prev.score ?? 0, clamp(event.score ?? 0, 0, 1000000)),
          updatedAt: Date.now(),
        };
        if (prev._id) await db.collection('festival_scores').doc(prev._id).update({ data: entry });
        else await db.collection('festival_scores').add({ data: entry });
        return { ok: true, festivalId, entry };
      }

      case 'health':
        return { ok: true, date: todayKey() };

      default:
        return { error: 'unknown action: ' + action };
    }
  } catch (e) {
    return { error: 'cloud function failed: ' + (e && (e.errMsg || e.message) || String(e)) };
  }
};
