// POST /api/player-save — saves a player's progress and consumables.
// Body: { phone, dob, progress, boosters, coins, diamonds, records,
// helpers, snakeColor }. The phone + date of birth must match the
// saved player (so nobody can overwrite a stranger's progress).
// PROGRESS and RECORDS (per-game bests) are merged with what the
// server already has, keeping the higher of everything — an older
// save can never overwrite better progress. CONSUMABLES are different:
// boosters, coins, Black Diamonds and per-game helpers are stored
// exactly as the client last reported them (replace, not merge) — a
// used booster stays used, spent coins stay spent, and only earning
// more on the device raises a count again. The snakeColor PREFERENCE
// is also stored latest-wins (validated against the palette), so the
// player's chosen snake colour follows their login to any phone.
// Returns the stored profile.
import {
  gameHandler, readJsonBody, httpError,
  cleanPhone, cleanDob,
  getPlayer, savePlayer, publicProfile,
  sanitizeProgress, sanitizeBoosters, mergeProgress,
  sanitizeAmount, mergeRecords, sanitizeHelpers, sanitizeSnakeColor
} from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  return gameHandler(res, async () => {
    const body = await readJsonBody(req);
    const phone = cleanPhone(body.phone);
    const dob = cleanDob(body.dob);
    if (!phone) throw new Error('Please enter a valid phone number.');
    if (!dob) throw new Error('Please choose your date of birth — it keeps your player yours.');

    const player = await getPlayer(phone);
    if (!player) throw httpError(404, 'No player is saved with this phone number yet. Log in first.');
    if (player.dob !== dob) {
      throw httpError(403, 'Those details do not match the player saved with this phone number.');
    }

    player.progress = mergeProgress(player.progress, sanitizeProgress(body.progress));
    player.records = mergeRecords(player.records, body.records);   // bests: keep the higher
    player.boosters = sanitizeBoosters(body.boosters);   // replace, never merge — spent boosters stay spent
    player.coins = sanitizeAmount(body.coins);          // replace — spent coins stay spent
    player.diamonds = sanitizeAmount(body.diamonds);    // replace — spent diamonds stay spent
    player.helpers = sanitizeHelpers(body.helpers);    // replace — used helpers stay used
    player.snakeColor = sanitizeSnakeColor(body.snakeColor);   // preference: latest choice wins, palette values only
    await savePlayer(player);
    return { ok: true, profile: publicProfile(player) };
  });
}
