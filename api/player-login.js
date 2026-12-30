// POST /api/player-login — the start-screen sign-in: full name + phone
// number + date of birth. The phone number is the player's identity.
// If a player already exists for that phone, the name AND date of birth
// must match the saved ones to load it (the same rule as the owner's
// other game); if nobody has that phone yet, a fresh profile is
// created. Returns the player's own profile (never the dob).
import {
  gameHandler, readJsonBody, httpError,
  cleanStr, cleanPhone, cleanDob, sameName,
  getPlayer, savePlayer, newPlayer, publicProfile
} from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  return gameHandler(res, async () => {
    const body = await readJsonBody(req);
    const name = cleanStr(body.name, 40);
    const phone = cleanPhone(body.phone);
    const dob = cleanDob(body.dob);
    if (name.length < 2) throw new Error('Please enter your full name.');
    if (!phone) throw new Error('Please enter a valid phone number.');
    if (!dob) throw new Error('Please choose your date of birth — it keeps your player yours.');

    const existing = await getPlayer(phone);
    if (existing) {
      if (!sameName(existing.name, name) || existing.dob !== dob) {
        throw httpError(403, 'Those details do not match the player saved with this phone number. Check the name and date of birth, or use a different phone number.');
      }
      return { ok: true, created: false, profile: publicProfile(existing) };
    }

    const player = newPlayer(name, phone, dob, Date.now());
    await savePlayer(player);
    return { ok: true, created: true, profile: publicProfile(player) };
  });
}
