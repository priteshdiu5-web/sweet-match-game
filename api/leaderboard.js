// GET or POST /api/leaderboard — the worldwide Top 100.
// Default game=sweet: ranked by highest level reached, then total
// score (the original Sweet Match behaviour, unchanged). The other
// games — ?game=snake|bubble|ludo|fruit|g2048 (query or POST body) —
// rank by that game's record in the player profile (best score, or
// Ludo wins); only players with a value above 0 appear.
// Give your phone number (query ?phone= or POST body) and your own
// entry is flagged, with your rank returned even when you are outside
// the Top 100. Responses contain ONLY name and game values — phone
// numbers and dates of birth never leave the server.
import {
  gameHandler, readJsonBody, cleanPhone,
  kv, kvGet, getPlayer, levelOf, sanitizeRecords, BOARD_KEY
} from './_lib.js';

const GAME_FIELDS = {
  snake: 'snakeBest',
  bubble: 'bubbleBest',
  fruit: 'fruitBest',
  g2048: 'g2048Best',
  ludo: 'ludoWins'
};

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  return gameHandler(res, async () => {
    let phone = '', game = 'sweet';
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      phone = cleanPhone(body.phone);
      if (typeof body.game === 'string') game = body.game;
    }
    if (req.query) {
      if (typeof req.query.phone === 'string') phone = cleanPhone(req.query.phone);
      if (typeof req.query.game === 'string') game = req.query.game;
    }
    if (game !== 'sweet' && !GAME_FIELDS[game]) game = 'sweet';

    if (game === 'sweet') return sweetBoard(phone);
    return gameBoard(phone, GAME_FIELDS[game]);
  });
}

async function sweetBoard(phone) {
  const flat = (await kv(['ZREVRANGE', BOARD_KEY, '0', '99', 'WITHSCORES'])) || [];
  const entries = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const p = await getPlayer(flat[i]);
    if (!p) continue;
    entries.push({
      rank: entries.length + 1,
      name: p.name,
      level: levelOf(p.progress),
      score: Math.floor((p.progress && p.progress.totalScore) || 0),
      isYou: phone !== '' && flat[i] === phone
    });
  }
  const totalPlayers = (await kv(['ZCARD', BOARD_KEY])) || 0;

  let you = null;
  if (phone) {
    const me = await getPlayer(phone);
    if (me) {
      const inTop = entries.find((e) => e.isYou);
      if (inTop) {
        you = { rank: inTop.rank, name: inTop.name, level: inTop.level, score: inTop.score };
      } else {
        const zrank = await kv(['ZREVRANK', BOARD_KEY, phone]);
        you = {
          rank: (zrank === null || zrank === undefined ? totalPlayers : zrank) + 1,
          name: me.name,
          level: levelOf(me.progress),
          score: Math.floor((me.progress && me.progress.totalScore) || 0)
        };
      }
    }
  }

  return { entries, totalPlayers, you };
}

/* Per-game boards scan the player records (the player count is small).
   Only players whose record for the game is above 0 are listed. */
async function gameBoard(phone, field) {
  const rows = [];
  let cursor = '0';
  do {
    const out = await kv(['SCAN', cursor, 'MATCH', 'sm:player:*', 'COUNT', '200']);
    cursor = String(out[0]);
    for (const key of out[1] || []) {
      const raw = await kvGet(key);
      if (!raw) continue;
      let p = null;
      try { p = JSON.parse(raw); } catch { p = null; }
      if (!p) continue;
      const value = sanitizeRecords(p.records)[field] || 0;
      if (value > 0) rows.push({ phone: p.phone, name: p.name, value });
    }
  } while (cursor !== '0');

  rows.sort((a, b) => b.value - a.value);
  const totalPlayers = rows.length;
  const entries = rows.slice(0, 100).map((r, i) => ({
    rank: i + 1,
    name: r.name,
    value: r.value,
    isYou: phone !== '' && r.phone === phone
  }));

  let you = null;
  if (phone) {
    const idx = rows.findIndex((r) => r.phone === phone);
    if (idx >= 0) you = { rank: idx + 1, name: rows[idx].name, value: rows[idx].value };
  }

  return { entries, totalPlayers, you };
}
