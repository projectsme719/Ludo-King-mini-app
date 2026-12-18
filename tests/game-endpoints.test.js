import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  handleMatchmaking,
  handleRoll,
  handleMove,
  handleReconnect,
} from '../tgcloud/endpoints/game.js';
import { FINISH_INDEX } from '../tgcloud/lib/ludo-engine.js';

const BOT_TOKEN = '123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11';

function signInitData(user, authDate = Math.floor(Date.now() / 1000)) {
  const entries = {
    auth_date: String(authDate),
    user: JSON.stringify(user),
  };
  const pairs = Object.entries(entries)
    .map(([k, v]) => `${k}=${v}`)
    .sort();
  const dataCheckString = pairs.join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const params = new URLSearchParams(entries);
  params.set('hash', hash);
  return params.toString();
}

function createMockContext({ coins = 1000, skipAuth = false } = {}) {
  const kvStore = new Map();
  const users = new Map();
  const matches = new Map();
  const matchPlayers = new Map();
  const matchEvents = [];
  const coinLedger = new Map();

  const db = {
    users,
    matches,
    matchPlayers,
    matchEvents,
    coinLedger,
    async execute(sql, params = []) {
      const q = sql.replace(/\s+/g, ' ').trim();

      if (q.startsWith('INSERT INTO users')) {
        const [telegramId, username, firstName, lastName, languageCode, createdAt, updatedAt] = params;
        const existing = users.get(telegramId);
        users.set(telegramId, {
          telegram_id: telegramId,
          username,
          first_name: firstName,
          last_name: lastName,
          language_code: languageCode,
          coins: existing ? existing.coins : coins,
          xp: existing ? existing.xp : 0,
          level: existing ? existing.level : 1,
          wins: existing ? existing.wins : 0,
          losses: existing ? existing.losses : 0,
          created_at: existing ? existing.created_at : createdAt,
          updated_at: updatedAt,
        });
        return { changes: 1 };
      }

      if (q.startsWith('SELECT coins FROM users')) {
        const u = users.get(params[0]);
        return u ? [{ coins: u.coins }] : [];
      }

      if (q.startsWith('INSERT OR IGNORE INTO coin_ledger')) {
        const [ledgerId, telegramId, matchId, deltaCoins, reason, idempotencyKey, createdAt] = params;
        if (coinLedger.has(idempotencyKey)) return { changes: 0 };
        coinLedger.set(idempotencyKey, { ledgerId, telegramId, matchId, deltaCoins, reason, createdAt });
        return { changes: 1 };
      }

      if (q.startsWith('UPDATE users SET coins = MAX(0, coins + ?)')) {
        const [delta, updatedAt, uid] = params;
        const u = users.get(uid);
        if (u) {
          u.coins = Math.max(0, u.coins + delta);
          u.updated_at = updatedAt;
        }
        return { changes: 1 };
      }

      if (q.startsWith('INSERT INTO matches')) {
        const [matchId, mode, status, entryFee, prizePool, seq, stateJson, startedAt, createdAt, updatedAt] = params;
        matches.set(matchId, {
          match_id: matchId,
          mode,
          status,
          entry_fee: entryFee,
          prize_pool: prizePool,
          seq,
          winner_telegram_id: null,
          state_json: stateJson,
          started_at: startedAt,
          finished_at: null,
          created_at: createdAt,
          updated_at: updatedAt,
        });
        return { changes: 1 };
      }

      if (q.startsWith('INSERT INTO match_players')) {
        const [matchId, telegramId, color, isBot, status, joinedAt, updatedAt] = params;
        matchPlayers.set(`${matchId}:${telegramId}`, {
          match_id: matchId,
          telegram_id: telegramId,
          color,
          is_bot: isBot,
          status,
          last_seq_acked: 0,
          payout: 0,
          joined_at: joinedAt,
          updated_at: updatedAt,
        });
        return { changes: 1 };
      }

      if (q.startsWith('INSERT INTO match_events')) {
        const [matchId, seq, eventType, actorColor, payloadJson, createdAt] = params;
        matchEvents.push({ matchId, seq, eventType, actorColor, payloadJson, createdAt });
        return { changes: 1 };
      }

      if (q.startsWith('SELECT status, winner_telegram_id FROM matches')) {
        const m = matches.get(params[0]);
        return m ? [m] : [];
      }

      if (q.startsWith('SELECT ledger_id FROM coin_ledger WHERE idempotency_key')) {
        return coinLedger.has(params[0]) ? [{ ledger_id: 'existing' }] : [];
      }

      if (q.startsWith('UPDATE match_players SET payout = ?')) {
        const [payout, updatedAt, matchId, uid] = params;
        const mp = matchPlayers.get(`${matchId}:${uid}`);
        if (mp) {
          mp.payout = payout;
          mp.updated_at = updatedAt;
        }
        return { changes: 1 };
      }

      if (q.startsWith('SELECT xp FROM users')) {
        const u = users.get(params[0]);
        return u ? [{ xp: u.xp }] : [];
      }

      if (q.startsWith('UPDATE users SET wins = wins + ?')) {
        const [wInc, lInc, xp, level, updatedAt, uid] = params;
        const u = users.get(uid);
        if (u) {
          u.wins += wInc;
          u.losses += lInc;
          u.xp = xp;
          u.level = level;
          u.updated_at = updatedAt;
        }
        return { changes: 1 };
      }

      if (q.startsWith('UPDATE matches SET seq = ?, state_json = ?')) {
        const [seq, stateJson, updatedAt, matchId] = params;
        const m = matches.get(matchId);
        if (m) {
          m.seq = seq;
          m.state_json = stateJson;
          m.updated_at = updatedAt;
        }
        return { changes: 1 };
      }

      if (q.startsWith('UPDATE matches SET seq = ?, state_json = ?, status = ?')) {
        const [seq, stateJson, status, winnerUid, , finishedAt, updatedAt, matchId] = params;
        const m = matches.get(matchId);
        if (m) {
          m.seq = seq;
          m.state_json = stateJson;
          m.status = status;
          m.winner_telegram_id = winnerUid ?? m.winner_telegram_id;
          if (winnerUid !== null && winnerUid !== undefined) {
            m.finished_at = m.finished_at ?? finishedAt;
          }
          m.updated_at = updatedAt;
        }
        return { changes: 1 };
      }

      if (q.startsWith('UPDATE matches SET status = \'FINISHED\'')) {
        const [winnerUid, finishedAt, updatedAt, matchId] = params;
        const m = matches.get(matchId);
        if (m) {
          m.status = 'FINISHED';
          m.winner_telegram_id = winnerUid ?? m.winner_telegram_id;
          m.finished_at = m.finished_at ?? finishedAt;
          m.updated_at = updatedAt;
        }
        return { changes: 1 };
      }

      if (q.startsWith('UPDATE match_players SET status = \'CONNECTED\'')) {
        const [lastSeqAcked, updatedAt, matchId, uid] = params;
        const mp = matchPlayers.get(`${matchId}:${uid}`);
        if (mp) {
          mp.status = 'CONNECTED';
          mp.last_seq_acked = lastSeqAcked;
          mp.updated_at = updatedAt;
        }
        return { changes: 1 };
      }

      return { changes: 0 };
    },
  };

  return {
    kv: {
      async get(key) {
        return kvStore.get(key) ?? null;
      },
      async put(key, value) {
        kvStore.set(key, value);
      },
    },
    db,
    env: {
      TELEGRAM_BOT_TOKEN: BOT_TOKEN,
      DEV_SKIP_AUTH: skipAuth ? 'true' : 'false',
    },
    _kvStore: kvStore,
  };
}

function makeRequest(body, initData) {
  const headers = { 'content-type': 'application/json' };
  if (initData) headers['x-telegram-init-data'] = initData;
  return new Request('https://example.com/api/game', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

test('auth enforcement rejects missing/invalid initData and allows valid HMAC', async () => {
  const ctx = createMockContext();
  const badReq = makeRequest({ mode: '2p' }, 'auth_date=1&hash=deadbeef');
  const badRes = await handleMatchmaking(ctx, badReq);
  assert.equal(badRes.status, 401);

  const user = { id: 5001, first_name: 'Sara' };
  const validInitData = signInitData(user);
  const okRes = await handleMatchmaking(ctx, makeRequest({ mode: '2p', entryFee: 100 }, validInitData));
  assert.equal(okRes.status, 200);
  const data = await okRes.json();
  assert.ok(data.matchId);
  assert.equal(ctx.db.users.get(5001).coins, 900);
});

test('matchmaking enforces insufficient coins with 402', async () => {
  const ctx = createMockContext({ coins: 50 });
  const user = { id: 5002, first_name: 'Nima' };
  const initData = signInitData(user);

  const res = await handleMatchmaking(ctx, makeRequest({ mode: '2p', entryFee: 200 }, initData));
  assert.equal(res.status, 402);
  const payload = await res.json();
  assert.equal(payload.error, 'INSUFFICIENT_COINS');
});

test('full game flow: matchmaking -> roll -> move -> reconnect -> finish & settlement', async () => {
  const ctx = createMockContext({ coins: 1000 });
  const user = { id: 7001, first_name: 'Reza' };
  const otherUser = { id: 7002, first_name: 'Other' };
  const initData = signInitData(user);
  const otherInitData = signInitData(otherUser);

  // 1. Matchmaking
  const mmRes = await handleMatchmaking(ctx, makeRequest({ mode: '2p', entryFee: 250 }, initData));
  assert.equal(mmRes.status, 200);
  const { matchId } = await mmRes.json();

  // Forbidden color check for another authenticated user
  const forbiddenRoll = await handleRoll(ctx, makeRequest({ matchId, color: 'red' }, otherInitData));
  assert.equal(forbiddenRoll.status, 403);

  // 2. Roll
  const rollRes = await handleRoll(ctx, makeRequest({ matchId, color: 'red' }, initData));
  assert.equal(rollRes.status, 200);
  const rollData = await rollRes.json();
  assert.ok(rollData.dice >= 1 && rollData.dice <= 6);

  // 3. Reconnect sync
  const recRes = await handleReconnect(
    ctx,
    makeRequest({ matchId, color: 'red', lastSeq: 1 }, initData)
  );
  assert.equal(recRes.status, 200);
  const recData = await recRes.json();
  assert.equal(recData.syncMode, 'DELTA');
  assert.ok(Array.isArray(recData.events));

  // 4. Prepare near-finish state for move -> finish + settlement
  const kvKey = `match:${matchId}`;
  const state = JSON.parse(ctx._kvStore.get(kvKey));
  state.turn = { color: 'red', phase: 'MOVE', deadline: Date.now() + 20000, dice: 2 };
  state.tokens.red = [
    { id: 'red_0', progress: FINISH_INDEX - 2 },
    { id: 'red_1', progress: FINISH_INDEX },
    { id: 'red_2', progress: FINISH_INDEX },
    { id: 'red_3', progress: FINISH_INDEX },
  ];
  ctx._kvStore.set(kvKey, JSON.stringify(state));

  const moveRes = await handleMove(
    ctx,
    makeRequest({ matchId, color: 'red', tokenId: 'red_0' }, initData)
  );
  assert.equal(moveRes.status, 200);
  const moveData = await moveRes.json();
  assert.equal(moveData.winnerId, 7001);
  assert.equal(moveData.settlement.settled, true);
  assert.equal(moveData.settlement.payout, 500);
  assert.equal(ctx.db.users.get(7001).wins, 1);
  assert.equal(ctx.db.users.get(7001).coins, 1250); // 1000 - 250 + 500

  // 5. Subsequent roll on finished match returns 409
  const postFinishRoll = await handleRoll(ctx, makeRequest({ matchId, color: 'red' }, initData));
  assert.equal(postFinishRoll.status, 409);
  const postFinishErr = await postFinishRoll.json();
  assert.equal(postFinishErr.error, 'MATCH_ALREADY_FINISHED');
});
