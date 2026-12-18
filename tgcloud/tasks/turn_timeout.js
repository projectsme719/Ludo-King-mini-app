import { openDb } from '../lib/db.js';
import { advanceTurn } from '../lib/ludo-engine.js';

export default async function turnTimeout(payload = {}) {
  const { matchId, expectedTurn } = payload;
  if (!matchId) return { ok: false, reason: 'missing_match_id' };

  const db = await openDb();
  const match = await db.get('SELECT * FROM matches WHERE id = ?', matchId);
  if (!match || match.status !== 'active') {
    return { ok: false, reason: 'inactive_or_missing' };
  }

  if (expectedTurn !== undefined && match.turn_number !== expectedTurn) {
    return { ok: false, reason: 'stale_timeout' };
  }

  const nextState = advanceTurn(match);
  await db.run(
    'UPDATE matches SET current_seat = ?, turn_number = ?, updated_at = ? WHERE id = ?',
    nextState.currentSeat,
    nextState.turnNumber,
    Date.now(),
    matchId
  );

  return { ok: true, matchId, turnNumber: nextState.turnNumber };
}
