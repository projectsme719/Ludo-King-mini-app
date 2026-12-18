import { createInitialTokens, rollServerDice, applyMove, getLegalMoves } from '../lib/ludo-engine.js';
import { createPlayerSession, onPlayerReconnect } from '../lib/reconnection.js';
import { verifyTelegramInitData, extractInitDataFromRequest } from '../lib/telegram-auth.js';
import { chargeEntryFee, settleMatch } from '../lib/economy.js';

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

async function authenticateRequest(ctx, req, body) {
  const initData = extractInitDataFromRequest(req) || body?.initData;
  const botToken = ctx.env?.TELEGRAM_BOT_TOKEN;

  // Allow explicit dev bypass only when DEV_SKIP_AUTH=true is configured
  if (ctx.env?.DEV_SKIP_AUTH === 'true' && !initData) {
    const devUserId = Number(body?.userId);
    if (!Number.isFinite(devUserId) || devUserId <= 0) {
      return { ok: false, response: json(401, { error: 'UNAUTHORIZED' }) };
    }
    return {
      ok: true,
      user: { id: devUserId, first_name: body?.firstName || 'Player' },
    };
  }

  const verified = verifyTelegramInitData(initData, botToken);
  if (!verified.ok) {
    return { ok: false, response: json(401, { error: verified.error }) };
  }
  if (!verified.user?.id) {
    return { ok: false, response: json(401, { error: 'MISSING_TELEGRAM_USER' }) };
  }

  return { ok: true, user: verified.user };
}

async function ensureUserRecord(ctx, tgUser) {
  if (!ctx.db) return;
  const now = Date.now();
  await ctx.db.execute(
    `INSERT INTO users (telegram_id, username, first_name, last_name, language_code, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(telegram_id) DO UPDATE SET
       username = excluded.username,
       first_name = excluded.first_name,
       last_name = excluded.last_name,
       language_code = excluded.language_code,
       updated_at = excluded.updated_at`,
    [
      tgUser.id,
      tgUser.username || null,
      tgUser.first_name || 'Player',
      tgUser.last_name || null,
      tgUser.language_code || null,
      now,
      now,
    ]
  );
}

export async function handleMatchmaking(ctx, req) {
  const body = await req.json().catch(() => ({}));
  const auth = await authenticateRequest(ctx, req, body);
  if (!auth.ok) return auth.response;

  const userId = auth.user.id;
  const mode = body.mode || '2p';
  const entryFee = Math.max(0, Number(body.entryFee || 0));

  await ensureUserRecord(ctx, auth.user);

  const now = Date.now();
  const matchId = `match_${userId}_${now}`;

  if (ctx.db && entryFee > 0) {
    const feeRes = await chargeEntryFee(ctx.db, {
      telegramId: userId,
      matchId,
      entryFee,
    });
    if (!feeRes.ok) {
      return json(402, { error: feeRes.error });
    }
  }

  const prizePool = entryFee * 2;
  const state = {
    matchId,
    mode,
    entryFee,
    prizePool,
    status: 'ACTIVE',
    seq: 1,
    turn: { color: 'red', phase: 'ROLL', deadline: now + 20000, dice: null },
    consecutiveSixes: 0,
    tokens: createInitialTokens(['red', 'yellow']),
    players: {
      red: createPlayerSession(userId, 'red'),
      yellow: createPlayerSession('bot_yellow', 'yellow'),
    },
    eventLog: [],
  };

  await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));

  if (ctx.db) {
    await ctx.db.execute(
      `INSERT INTO matches (match_id, mode, status, entry_fee, prize_pool, seq, state_json, started_at, created_at, updated_at)
       VALUES (?, ?, 'ACTIVE', ?, ?, 1, ?, ?, ?, ?)`,
      [matchId, mode, entryFee, prizePool, JSON.stringify(state), now, now, now]
    );
    await ctx.db.execute(
      `INSERT INTO match_players (match_id, telegram_id, color, is_bot, status, joined_at, updated_at)
       VALUES (?, ?, 'red', 0, 'CONNECTED', ?, ?)`,
      [matchId, userId, now, now]
    );
  }

  return json(200, { matchId, state });
}

export async function handleRoll(ctx, req) {
  const body = await req.json().catch(() => ({}));
  const auth = await authenticateRequest(ctx, req, body);
  if (!auth.ok) return auth.response;

  const { matchId, color } = body;
  const raw = await ctx.kv.get(`match:${matchId}`);
  if (!raw) return json(404, { error: 'MATCH_NOT_FOUND' });

  const state = JSON.parse(raw);
  if (state.status === 'FINISHED') {
    return json(409, { error: 'MATCH_ALREADY_FINISHED' });
  }
  const playerSession = state.players?.[color];
  if (!playerSession || String(playerSession.userId) !== String(auth.user.id)) {
    return json(403, { error: 'FORBIDDEN_COLOR' });
  }
  if (state.turn.color !== color || state.turn.phase !== 'ROLL') {
    return json(409, { error: 'NOT_YOUR_ROLL_PHASE' });
  }

  const dice = rollServerDice();
  state.consecutiveSixes = dice === 6 ? state.consecutiveSixes + 1 : 0;
  const legalMoves = getLegalMoves(state.tokens[color], dice, state.consecutiveSixes);

  state.seq += 1;
  state.turn.dice = dice;
  state.turn.phase = legalMoves.length > 0 ? 'MOVE' : 'END';
  const event = { seq: state.seq, type: 'DICE_ROLLED', color, dice, legalMoves };
  state.eventLog.push(event);

  await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));

  if (ctx.db) {
    const now = Date.now();
    await ctx.db.execute(
      `INSERT INTO match_events (match_id, seq, event_type, actor_color, payload_json, created_at)
       VALUES (?, ?, 'DICE_ROLLED', ?, ?, ?)`,
      [matchId, state.seq, color, JSON.stringify(event), now]
    );
    await ctx.db.execute(
      `UPDATE matches SET seq = ?, state_json = ?, updated_at = ? WHERE match_id = ?`,
      [state.seq, JSON.stringify(state), now, matchId]
    );
  }

  return json(200, { seq: state.seq, dice, legalMoves });
}

export async function handleMove(ctx, req) {
  const body = await req.json().catch(() => ({}));
  const auth = await authenticateRequest(ctx, req, body);
  if (!auth.ok) return auth.response;

  const { matchId, color, tokenId } = body;
  const raw = await ctx.kv.get(`match:${matchId}`);
  if (!raw) return json(404, { error: 'MATCH_NOT_FOUND' });

  const state = JSON.parse(raw);
  if (state.status === 'FINISHED') {
    return json(409, { error: 'MATCH_ALREADY_FINISHED' });
  }
  const playerSession = state.players?.[color];
  if (!playerSession || String(playerSession.userId) !== String(auth.user.id)) {
    return json(403, { error: 'FORBIDDEN_COLOR' });
  }
  if (state.turn.color !== color || state.turn.phase !== 'MOVE') {
    return json(409, { error: 'NOT_YOUR_MOVE_PHASE' });
  }

  const result = applyMove(state, color, tokenId, state.turn.dice);
  if (!result.ok) return json(400, { error: result.reason });

  state.seq += 1;
  const event = { seq: state.seq, type: 'TOKEN_MOVED', color, ...result };
  state.eventLog.push(event);

  const now = Date.now();
  let winnerId = null;
  if (result.finishedAll) {
    state.status = 'FINISHED';
    winnerId = auth.user.id;
    state.winnerId = winnerId;
    state.eventLog.push({ seq: state.seq + 1, type: 'MATCH_FINISHED', winnerId, prizePool: state.prizePool || 0 });
    state.seq += 1;
  } else if (!result.grantsExtraTurn) {
    const order = Object.keys(state.tokens);
    const nextIdx = (order.indexOf(color) + 1) % order.length;
    state.turn = { color: order[nextIdx], phase: 'ROLL', deadline: now + 20000, dice: null };
    state.consecutiveSixes = 0;
  } else {
    state.turn.phase = 'ROLL';
    state.turn.dice = null;
    state.turn.deadline = now + 20000;
  }

  await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));

  let settlement = null;
  if (ctx.db) {
    await ctx.db.execute(
      `INSERT INTO match_events (match_id, seq, event_type, actor_color, payload_json, created_at)
       VALUES (?, ?, 'TOKEN_MOVED', ?, ?, ?)`,
      [matchId, state.seq, color, JSON.stringify(event), now]
    );
    await ctx.db.execute(
      `UPDATE matches
       SET seq = ?, state_json = ?, status = ?, winner_telegram_id = COALESCE(?, winner_telegram_id),
           finished_at = CASE WHEN ? IS NOT NULL THEN ? ELSE finished_at END, updated_at = ?
       WHERE match_id = ?`,
      [state.seq, JSON.stringify(state), winnerId ? 'FINISHED' : 'ACTIVE', winnerId, winnerId, now, now, matchId]
    );

    if (winnerId) {
      settlement = await settleMatch(ctx.db, {
        matchId,
        winnerId,
        playersByColor: state.players,
        prizePool: state.prizePool ?? (state.entryFee || 0) * 2,
      });
    }
  }

  return json(200, { seq: state.seq, result, turn: state.turn, winnerId, settlement });
}

export async function handleReconnect(ctx, req) {
  const body = await req.json().catch(() => ({}));
  const auth = await authenticateRequest(ctx, req, body);
  if (!auth.ok) return auth.response;

  const { matchId, color, lastSeq = 0 } = body;
  const raw = await ctx.kv.get(`match:${matchId}`);
  if (!raw) return json(404, { error: 'MATCH_NOT_FOUND' });

  const state = JSON.parse(raw);
  const session = state.players?.[color];
  if (!session) return json(404, { error: 'PLAYER_NOT_IN_MATCH' });
  if (String(session.userId) !== String(auth.user.id)) {
    return json(403, { error: 'FORBIDDEN_COLOR' });
  }

  const syncPayload = onPlayerReconnect(session, lastSeq, state, state.eventLog);
  session.lastSeqAcked = Math.max(session.lastSeqAcked || 0, Number(lastSeq) || 0);
  await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));

  if (ctx.db) {
    const now = Date.now();
    await ctx.db.execute(
      `UPDATE match_players SET status = 'CONNECTED', last_seq_acked = ?, updated_at = ?
       WHERE match_id = ? AND telegram_id = ?`,
      [session.lastSeqAcked, now, matchId, auth.user.id]
    );
  }

  return json(200, syncPayload);
}
