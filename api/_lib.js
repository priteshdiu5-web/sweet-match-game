// Sweet Match — shared server helpers.
// Secrets come ONLY from environment variables. Nothing secret is in code.
// Data lives in an Upstash Redis store reached through its REST API
// (env vars KV_REST_API_URL / KV_REST_API_TOKEN). This game shares the
// owner's existing store with his other game, so EVERY key here is
// prefixed "sm:" and the two games can never collide.
// If the store is not connected (env vars missing), every helper fails
// safe and the endpoints return a clear 503 — the game itself keeps
// working fully offline on the player's device.

/* ---------------- data layer (Upstash Redis REST) ---------------- */
export function kvUrl() {
  return process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
}
export function kvToken() {
  return process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
}
export function kvConfigured() { return !!(kvUrl() && kvToken()); }

export async function kv(command) {
  if (!kvConfigured()) throw new Error('store_not_configured');
  const r = await fetch(kvUrl(), {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${kvToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  });
  if (!r.ok) throw new Error('store_error_' + r.status);
  const data = await r.json();
  if (data.error) throw new Error('store_error');
  return data.result;
}
export async function kvGet(key) { return kv(['GET', key]); }
export async function kvSet(key, value) { return kv(['SET', key, value]); }

/* ---------------- request helpers ---------------- */
export function readJsonBody(req) {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 100000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}
export function fail(res, code, message) { return res.status(code).json({ error: message }); }
export function storeGuard(res) {
  if (!kvConfigured()) { fail(res, 503, 'The game server is not switched on yet. Please check back soon.'); return false; }
  return true;
}
// Endpoints turn thrown Errors into friendly responses, like the owner's
// other game: store problems are 503s, bad input is a 400 with a message.
export async function gameHandler(res, fn) {
  if (!storeGuard(res)) return;
  try {
    const out = await fn();
    return res.status(200).json(out);
  } catch (e) {
    if (e && e.status) return fail(res, e.status, e.message);
    if (e && (e.message === 'store_not_configured' || String(e.message || '').startsWith('store_error'))) {
      return fail(res, 503, 'The game server is not available right now. Please try again soon.');
    }
    return fail(res, 400, (e && e.message) || 'Something went wrong. Please try again.');
  }
}
export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

/* ---------------- input validation ---------------- */
export function cleanStr(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}
export function cleanPhone(v) {
  const digits = typeof v === 'string' || typeof v === 'number' ? String(v).replace(/[^\d]/g, '') : '';
  return digits.length >= 7 && digits.length <= 15 ? digits : '';
}
const DOB_RE = /^\d{4}-\d{2}-\d{2}$/;
export function cleanDob(v) {
  const s = cleanStr(v, 10);
  if (!DOB_RE.test(s)) return '';
  const d = new Date(s + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return '';
  const today = new Date().toISOString().slice(0, 10);
  if (s < '1900-01-01' || s > today) return '';
  return s;
}
export function sameName(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

/* ---------------- players in the store ----------------
   Player record (JSON at sm:player:<phone>):
   { name, phone, dob ("YYYY-MM-DD"),
     progress: { unlocked, stars {level:0..3}, best {level:score}, totalScore },
     boosters: { bomb, hammer, lightning },
     createdAt, updatedAt }
   Leaderboard: sm:board — ZSET member = phone,
     score = levelReached * 1e9 + min(totalScore, 999999999),
     so one number sorts by highest level first, then total score.
   Phone numbers and dates of birth NEVER leave the server in a
   leaderboard response — only name, level and total score do.        */
export const BOARD_KEY = 'sm:board';
const playerKey = (phone) => 'sm:player:' + phone;

export function defaultProgress() { return { unlocked: 1, stars: {}, best: {}, totalScore: 0 }; }
export function defaultBoosters() { return { bomb: 3, hammer: 3, lightning: 3 }; }
export function newPlayer(name, phone, dob, now) {
  return {
    name, phone, dob,
    progress: defaultProgress(),
    boosters: defaultBoosters(),
    createdAt: now, updatedAt: now
  };
}

/** Highest level reached: the unlocked level, or the best completed one. */
export function levelOf(progress) {
  if (!progress) return 1;
  let best = 0;
  for (const k of Object.keys(progress.best || {})) best = Math.max(best, parseInt(k, 10) || 0);
  return Math.max(1, progress.unlocked || 1, best);
}
export function boardScore(progress) {
  const score = Math.min(Math.max(0, Math.floor((progress && progress.totalScore) || 0)), 999999999);
  return levelOf(progress) * 1e9 + score;
}

function cleanLevelMap(input, maxVal) {
  const out = {};
  if (!input || typeof input !== 'object') return out;
  let count = 0;
  for (const k of Object.keys(input)) {
    if (count >= 10000) break;
    const lv = parseInt(k, 10);
    const v = Number(input[k]);
    if (!Number.isFinite(lv) || lv < 1 || lv > 100000) continue;
    if (!Number.isFinite(v)) continue;
    out[lv] = Math.min(maxVal, Math.max(0, Math.floor(v)));
    count++;
  }
  return out;
}
/** Validates and clamps a progress object sent by a client. */
export function sanitizeProgress(input) {
  const p = input && typeof input === 'object' ? input : {};
  const stars = cleanLevelMap(p.stars, 3);
  const best = cleanLevelMap(p.best, 1e9);
  const unlockedRaw = Math.floor(Number(p.unlocked));
  return {
    unlocked: Number.isFinite(unlockedRaw) ? Math.min(100000, Math.max(1, unlockedRaw)) : 1,
    stars,
    best,
    totalScore: Object.values(best).reduce((a, b) => a + b, 0)
  };
}
export function sanitizeBoosters(input) {
  const b = input && typeof input === 'object' ? input : {};
  const one = (v) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) ? Math.min(999, Math.max(0, n)) : 0;
  };
  return { bomb: one(b.bomb), hammer: one(b.hammer), lightning: one(b.lightning) };
}
/**
 * Merges two progress objects keeping the HIGHER of everything, so an
 * older or emptier save can never overwrite better progress.
 * totalScore is recomputed from the merged best scores.
 */
export function mergeProgress(a, b) {
  const pa = sanitizeProgress(a), pb = sanitizeProgress(b);
  const stars = { ...pa.stars };
  for (const k of Object.keys(pb.stars)) stars[k] = Math.max(stars[k] || 0, pb.stars[k]);
  const best = { ...pa.best };
  for (const k of Object.keys(pb.best)) best[k] = Math.max(best[k] || 0, pb.best[k]);
  return {
    unlocked: Math.max(pa.unlocked, pb.unlocked),
    stars,
    best,
    totalScore: Object.values(best).reduce((x, y) => x + y, 0)
  };
}
/* Boosters are deliberately NOT merged. Unlike progress, booster counts
   are stored exactly as the playing device last reported them (replace,
   never keep-the-higher): a used booster stays used, and the only way a
   count goes up is the player earning a refill (watching an ad, +1) on
   the device, which then saves the new count. A keep-the-higher merge
   here made spent boosters come back to 3 on the next sync. */

export async function getPlayer(phone) {
  if (!phone) return null;
  const raw = await kvGet(playerKey(phone));
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}
export async function savePlayer(player) {
  player.updatedAt = Date.now();
  await kvSet(playerKey(player.phone), JSON.stringify(player));
  await kv(['ZADD', BOARD_KEY, String(boardScore(player.progress)), player.phone]);
}
/** What a player may be shown about their own profile — never the dob. */
export function publicProfile(player) {
  return {
    name: player.name,
    progress: sanitizeProgress(player.progress),
    boosters: sanitizeBoosters(player.boosters)
  };
}
