import { COLORS } from '../lib/ludo-engine.js';

function computeNextSeat(currentSeat, playersByColor = {}) {
  const activeColors = Object.keys(playersByColor).length
    ? Object.keys(playersByColor)
    : COLORS;
  const idx = activeColors.indexOf(currentSeat);
  if (idx === -1) return activeColors[0] ?? 'red';
  return activeColors[(idx + 1) % activeColors.length];
}

export default async function turnTimeout(payload = {}, ctx = {}) {
  const { matchId, expectedTurn } = payload;
  if (!matchId) return { ok: false, reason: 'missing_match_id' };

  const db = ctx?.db ?? payload?.db;
  if (!db) return { ok: false, reason: 'missing_db_context' };

  const rows = await db.execute(
    'SELECT match_id, status, seq, state_json FROM matches WHERE match_id = ?',
    [matchId]
  );
  const match = rows?.[0];
  if (!match || match.status !== 'ACTIVE') {
    return { ok: false, reason: 'inactive_or_missing' };
  }

  const currentSeq = Number(match.seq ?? 0);
  if (expectedTurn !== undefined && currentSeq !== expectedTurn) {
    return { ok: false, reason: 'stale_timeout' };
  }

  let state = {};
  try {
    state = match.state_json ? JSON.parse(match.state_json) : {};
  } catch {
    state = {};
  }

  const nextSeat = computeNextSeat(state.currentTurn, state.playersByColor);
  const nextSeq = currentSeq + 1;
  const now = Date.now();

  const nextState = {
    ...state,
    currentTurn: nextSeat,
    consecutiveSixes: 0,
    seq: nextSeq,
  };

  await db.execute(
    `UPDATE matches
     SET seq = ?, state_json = ?, updated_at = ?
     WHERE match_id = ?`,
    [nextSeq, JSON.stringify(nextState), now, matchId]
  );

  return { ok: true, matchId, turnNumber: nextSeq, currentSeat: nextSeat };
}
