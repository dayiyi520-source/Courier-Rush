/**
 * Courier Rush cloud save.
 *
 * Identity: wx-server-sdk OPENID (anonymous per-game user id, not personal info).
 * Collection: saves — one document per openid, payload is an opaque key/value snapshot
 * of the client's `courier_rush_v2_` storage entries. The server never interprets the
 * payload; merge policy lives on the client so it can stay in sync with GameCore.
 *
 * Actions:
 *   load -> { ok, found, payload?, updatedAt? }
 *   save -> { ok }   (upsert by openid)
 */
const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();
const COLLECTION = 'saves';
const MAX_PAYLOAD_BYTES = 256 * 1024;

exports.main = async (event) => {
  let OPENID = '';
  try {
    OPENID = (cloud.getWXContext() || {}).OPENID || '';
  } catch (e) {
    OPENID = '';
  }
  if (!OPENID) return { ok: false, error: 'no openid' };

  const action = String((event && event.action) || '');

  try {
    if (action === 'load') {
      const res = await db.collection(COLLECTION).where({ openid: OPENID }).limit(1).get();
      const doc = res.data && res.data[0];
      if (!doc) return { ok: true, found: false };
      return {
        ok: true,
        found: true,
        payload: doc.payload || null,
        updatedAt: typeof doc.updatedAt === 'number' ? doc.updatedAt : 0,
        version: typeof doc.version === 'number' ? doc.version : 1,
      };
    }

    if (action === 'save') {
      const payload = event && event.payload;
      if (!payload || typeof payload !== 'object') {
        return { ok: false, error: 'bad payload' };
      }

      const serialized = JSON.stringify(payload);
      if (serialized.length > MAX_PAYLOAD_BYTES) {
        return { ok: false, error: 'payload too large' };
      }

      const updatedAt = typeof event.updatedAt === 'number' && event.updatedAt > 0
        ? event.updatedAt
        : Date.now();
      const version = typeof event.version === 'number' ? event.version : 1;

      const existing = await db.collection(COLLECTION).where({ openid: OPENID }).limit(1).get();
      if (existing.data && existing.data.length > 0) {
        await db.collection(COLLECTION).doc(existing.data[0]._id).update({
          data: { payload, updatedAt, version, serverTime: db.serverDate() },
        });
      } else {
        await db.collection(COLLECTION).add({
          data: { openid: OPENID, payload, updatedAt, version, serverTime: db.serverDate() },
        });
      }
      return { ok: true, updatedAt };
    }

    return { ok: false, error: 'unknown action' };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
};
