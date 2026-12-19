function isNumericTelegramId(value) {
  return typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value));
}

function computeLevelFromXp(xp) {
  return Math.max(1, Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1);
}

function generateLedgerId() {
  if (globalThis.crypto?.randomUUID) {
    return `ldg_${globalThis.crypto.randomUUID()}`;
  }
  return `ldg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Applies an idempotent coin ledger entry and updates users.coins.
 * Returns { applied: boolean, reason?: string }.
 */
export async function applyLedgerEntry(db, { telegramId, matchId = null, deltaCoins, reason, idempotencyKey }) {
  if (!db || !isNumericTelegramId(telegramId)) {
    return { applied: false, reason: 'SKIPPED_NON_DB_USER' };
  }
  const uid = Number(telegramId);
  const now = Date.now();
  const ledgerId = generateLedgerId();

  // Guard against overdraft when deducting coins
  if (deltaCoins < 0) {
    const rows = await db.execute(
      `SELECT coins FROM users WHERE telegram_id = ?`,
      [uid]
    );
    const currentCoins = Number(rows?.[0]?.coins ?? 0);
    if (currentCoins < Math.abs(deltaCoins)) {
      return { applied: false, reason: 'INSUFFICIENT_COINS' };
    }
  }

  const insertResult = await db.execute(
    `INSERT OR IGNORE INTO coin_ledger (ledger_id, telegram_id, match_id, delta_coins, reason, idempotency_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [ledgerId, uid, matchId, deltaCoins, reason, idempotencyKey, now]
  );

  const changes = Number(insertResult?.changes ?? insertResult?.meta?.changes ?? 0);
  if (changes === 0) {
    return { applied: false, reason: 'DUPLICATE_IDEMPOTENCY_KEY' };
  }

  await db.execute(
    `UPDATE users
     SET coins = MAX(0, coins + ?), updated_at = ?
     WHERE telegram_id = ?`,
    [deltaCoins, now, uid]
  );

  return { applied: true, ledgerId };
}

export async function chargeEntryFee(db, { telegramId, matchId, entryFee }) {
  const fee = Math.max(0, Number(entryFee || 0));
  if (!db || fee === 0 || !isNumericTelegramId(telegramId)) {
    return { ok: true, charged: 0 };
  }
  const res = await applyLedgerEntry(db, {
    telegramId: Number(telegramId),
    matchId,
    deltaCoins: -fee,
    reason: 'ENTRY_FEE',
    idempotencyKey: `entry:${matchId}:${telegramId}`,
  });
  if (!res.applied && res.reason === 'INSUFFICIENT_COINS') {
    return { ok: false, error: 'INSUFFICIENT_COINS' };
  }
  return { ok: true, charged: fee, ledgerId: res.ledgerId };
}

/**
 * Settles a finished match idempotently:
 * - Credits prizePool to human winner (if numeric telegram_id)
 * - Updates match_players.payout
 * - Increments wins/losses and XP/level for human participants
 */
export async function settleMatch(db, { matchId, winnerId, playersByColor, prizePool = 0 }) {
  if (!db || !matchId) return { settled: false };

  // Check if already settled via idempotent win ledger key or match status
  const existingRows = await db.execute(
    `SELECT status, winner_telegram_id FROM matches WHERE match_id = ?`,
    [matchId]
  );
  const currentMatch = existingRows?.[0];
  if (!currentMatch) return { settled: false, reason: 'MATCH_NOT_FOUND' };

  const existingWinLedger = await db.execute(
    `SELECT ledger_id FROM coin_ledger WHERE idempotency_key = ?`,
    [`win:${matchId}:${winnerId}`]
  );
  const alreadyCredited = Array.isArray(existingWinLedger) && existingWinLedger.length > 0;

  const now = Date.now();
  const pool = Math.max(0, Number(prizePool || 0));
  const winnerIsHuman = isNumericTelegramId(winnerId);
  const winnerUid = winnerIsHuman ? Number(winnerId) : null;

  if (winnerIsHuman && pool > 0 && !alreadyCredited) {
    await applyLedgerEntry(db, {
      telegramId: winnerUid,
      matchId,
      deltaCoins: pool,
      reason: 'MATCH_WIN',
      idempotencyKey: `win:${matchId}:${winnerUid}`,
    });
  }

  const playerEntries = Object.values(playersByColor || {});
  for (const session of playerEntries) {
    if (!isNumericTelegramId(session.userId)) continue;
    const uid = Number(session.userId);
    const isWinner = winnerIsHuman && uid === winnerUid;
    const payout = isWinner ? pool : 0;
    const xpGain = isWinner ? 50 : 15;

    await db.execute(
      `UPDATE match_players
       SET payout = ?, updated_at = ?
       WHERE match_id = ? AND telegram_id = ?`,
      [payout, now, matchId, uid]
    );

    const userRows = await db.execute(
      `SELECT xp FROM users WHERE telegram_id = ?`,
      [uid]
    );
    const prevXp = Number(userRows?.[0]?.xp ?? 0);
    const nextXp = prevXp + xpGain;
    const nextLevel = computeLevelFromXp(nextXp);

    await db.execute(
      `UPDATE users
       SET wins = wins + ?,
           losses = losses + ?,
           xp = ?,
           level = ?,
           updated_at = ?
       WHERE telegram_id = ?`,
      [isWinner ? 1 : 0, isWinner ? 0 : 1, nextXp, nextLevel, now, uid]
    );
  }

  await db.execute(
    `UPDATE matches
     SET status = 'FINISHED',
         winner_telegram_id = COALESCE(?, winner_telegram_id),
         finished_at = COALESCE(finished_at, ?),
         updated_at = ?
     WHERE match_id = ?`,
    [winnerUid, now, now, matchId]
  );

  return { settled: true, winnerId: winnerUid, payout: winnerIsHuman ? pool : 0 };
}
