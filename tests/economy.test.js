import test from 'node:test';
import assert from 'node:assert/strict';
import { applyLedgerEntry, chargeEntryFee, settleMatch } from '../tgcloud/lib/economy.js';

function createMockDb() {
  const users = new Map([
    [101, { telegram_id: 101, coins: 500, xp: 0, level: 1, wins: 0, losses: 0 }],
    [102, { telegram_id: 102, coins: 500, xp: 0, level: 1, wins: 0, losses: 0 }],
  ]);
  const matches = new Map([
    ['m1', { match_id: 'm1', status: 'ACTIVE', winner_telegram_id: null, finished_at: null }],
  ]);
  const matchPlayers = new Map([
    ['m1:101', { match_id: 'm1', telegram_id: 101, payout: 0 }],
    ['m1:102', { match_id: 'm1', telegram_id: 102, payout: 0 }],
  ]);
  const ledgerByKey = new Map();

  return {
    users,
    matches,
    matchPlayers,
    ledgerByKey,
    async execute(sql, params = []) {
      const q = sql.replace(/\s+/g, ' ').trim();
      if (q.startsWith('SELECT coins FROM users')) {
        const u = users.get(params[0]);
        return u ? [{ coins: u.coins }] : [];
      }
      if (q.startsWith('INSERT OR IGNORE INTO coin_ledger')) {
        const [, telegramId, matchId, deltaCoins, reason, idempotencyKey] = params;
        if (ledgerByKey.has(idempotencyKey)) return { changes: 0 };
        ledgerByKey.set(idempotencyKey, { telegramId, matchId, deltaCoins, reason });
        return { changes: 1 };
      }
      if (q.startsWith('UPDATE users SET coins = MAX(0, coins + ?)')) {
        const [delta, , uid] = params;
        const u = users.get(uid);
        if (u) u.coins = Math.max(0, u.coins + delta);
        return { changes: 1 };
      }
      if (q.startsWith('SELECT status, winner_telegram_id FROM matches')) {
        const m = matches.get(params[0]);
        return m ? [m] : [];
      }
      if (q.startsWith('SELECT ledger_id FROM coin_ledger WHERE idempotency_key')) {
        return ledgerByKey.has(params[0]) ? [{ ledger_id: 'existing' }] : [];
      }
      if (q.startsWith('UPDATE match_players SET payout = ?')) {
        const [payout, , matchId, uid] = params;
        const mp = matchPlayers.get(`${matchId}:${uid}`);
        if (mp) mp.payout = payout;
        return { changes: 1 };
      }
      if (q.startsWith('SELECT xp FROM users')) {
        const u = users.get(params[0]);
        return u ? [{ xp: u.xp }] : [];
      }
      if (q.startsWith('UPDATE users SET wins = wins + ?')) {
        const [wInc, lInc, xp, level, , uid] = params;
        const u = users.get(uid);
        if (u) {
          u.wins += wInc;
          u.losses += lInc;
          u.xp = xp;
          u.level = level;
        }
        return { changes: 1 };
      }
      if (q.startsWith('UPDATE matches SET status = \'FINISHED\'')) {
        const [winnerUid, finishedAt, , matchId] = params;
        const m = matches.get(matchId);
        if (m) {
          m.status = 'FINISHED';
          m.winner_telegram_id = winnerUid ?? m.winner_telegram_id;
          m.finished_at = m.finished_at ?? finishedAt;
        }
        return { changes: 1 };
      }
      return { changes: 0 };
    },
  };
}

test('chargeEntryFee deducts coins, prevents overdraft, and is idempotent', async () => {
  const db = createMockDb();
  const r1 = await chargeEntryFee(db, { telegramId: 101, matchId: 'm1', entryFee: 200 });
  assert.equal(r1.ok, true);
  assert.equal(db.users.get(101).coins, 300);

  // Duplicate key should not double-charge
  const dup = await applyLedgerEntry(db, {
    telegramId: 101,
    matchId: 'm1',
    deltaCoins: -200,
    reason: 'ENTRY_FEE',
    idempotencyKey: 'entry:m1:101',
  });
  assert.equal(dup.applied, false);
  assert.equal(dup.reason, 'DUPLICATE_IDEMPOTENCY_KEY');
  assert.equal(db.users.get(101).coins, 300);

  // Overdraft guard
  const fail = await chargeEntryFee(db, { telegramId: 101, matchId: 'm2', entryFee: 9999 });
  assert.equal(fail.ok, false);
  assert.equal(fail.error, 'INSUFFICIENT_COINS');
});

test('settleMatch awards prize pool once, updates payouts, and increments wins/losses', async () => {
  const db = createMockDb();
  const playersByColor = {
    red: { userId: 101, color: 'red' },
    yellow: { userId: 102, color: 'yellow' },
  };

  const s1 = await settleMatch(db, { matchId: 'm1', winnerId: 101, playersByColor, prizePool: 400 });
  assert.equal(s1.settled, true);
  assert.equal(db.users.get(101).coins, 900);
  assert.equal(db.users.get(101).wins, 1);
  assert.equal(db.users.get(102).losses, 1);
  assert.equal(db.matchPlayers.get('m1:101').payout, 400);

  // Second settlement call must not double-credit prize pool
  await settleMatch(db, { matchId: 'm1', winnerId: 101, playersByColor, prizePool: 400 });
  assert.equal(db.users.get(101).coins, 900);
});
