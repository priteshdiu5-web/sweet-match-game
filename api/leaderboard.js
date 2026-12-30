// GET or POST /api/leaderboard — the worldwide Top 100, ranked by
// highest level reached, then total score. Give your phone number
// (query ?phone= or POST body) and your own entry is flagged, with
// your rank returned even when you are outside the Top 100.
// Responses contain ONLY name, level and total score — phone numbers
// and dates of birth never leave the server.
import {
  gameHandler, readJsonBody, cleanPhone,
  kv, getPlayer, levelOf, BOARD_KEY
} from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  return gameHandler(res, async () => {
    let phone = '';
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      phone = cleanPhone(body.phone);
    } else if (req.query && typeof req.query.phone === 'string') {
      phone = cleanPhone(req.query.phone);
    }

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
  });
}
