// POST /api/player-save — saves a player's progress and boosters.
// Body: { phone, dob, progress, boosters }. The phone + date of birth
// must match the saved player (so nobody can overwrite a stranger's
// progress). PROGRESS is merged with what the server already has,
// keeping the higher of everything — an older save can never overwrite
// better progress. BOOSTERS are different: they are stored exactly as
// the client last reported them (replace, not merge) — a used booster
// stays used, and only an ad refill on the device raises a count again.
// Returns the stored profile.
import {
  gameHandler, readJsonBody, httpError,
  cleanPhone, cleanDob,
  getPlayer, savePlayer, publicProfile,
  sanitizeProgress, sanitizeBoosters, mergeProgress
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
    player.boosters = sanitizeBoosters(body.boosters);   // replace, never merge — spent boosters stay spent
    await savePlayer(player);
    return { ok: true, profile: publicProfile(player) };
  });
}
