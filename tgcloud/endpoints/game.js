import { createInitialTokens, rollServerDice, applyMove, getLegalMoves } from '../lib/ludo-engine.js';
import { createPlayerSession, onPlayerReconnect } from '../lib/reconnection.js';

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export async function handleMatchmaking(ctx, req) {
  const { userId, mode = '2p', entryFee = 0 } = await req.json();
  if (!userId) return json(400, { error: 'MISSING_USER_ID' });

  const matchId = `match_${userId}_${Date.now()}`;
  const state = {
    matchId,
    mode,
    entryFee,
    seq: 1,
    turn: { color: 'red', phase: 'ROLL', deadline: Date.now() + 20000, dice: null },
    consecutiveSixes: 0,
    tokens: createInitialTokens(['red', 'yellow']),
    players: {
      red: createPlayerSession(userId, 'red'),
      yellow: createPlayerSession('bot_yellow', 'yellow'),
    },
    eventLog: [],
  };

  await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));
  return json(200, { matchId, state });
}

export async function handleRoll(ctx, req) {
  const { matchId, color } = await req.json();
  const raw = await ctx.kv.get(`match:${matchId}`);
  if (!raw) return json(404, { error: 'MATCH_NOT_FOUND' });

  const state = JSON.parse(raw);
  if (state.turn.color !== color || state.turn.phase !== 'ROLL') {
    return json(409, { error: 'NOT_YOUR_ROLL_PHASE' });
  }

  const dice = rollServerDice();
  state.consecutiveSixes = dice === 6 ? state.consecutiveSixes + 1 : 0;
  const legalMoves = getLegalMoves(state.tokens[color], dice, state.consecutiveSixes);

  state.seq += 1;
  state.turn.dice = dice;
  state.turn.phase = legalMoves.length > 0 ? 'MOVE' : 'END';
  state.eventLog.push({ seq: state.seq, type: 'DICE_ROLLED', color, dice, legalMoves });

  await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));
  return json(200, { seq: state.seq, dice, legalMoves });
}

export async function handleMove(ctx, req) {
  const { matchId, color, tokenId } = await req.json();
  const raw = await ctx.kv.get(`match:${matchId}`);
  if (!raw) return json(404, { error: 'MATCH_NOT_FOUND' });

  const state = JSON.parse(raw);
  if (state.turn.color !== color || state.turn.phase !== 'MOVE') {
    return json(409, { error: 'NOT_YOUR_MOVE_PHASE' });
  }

  const result = applyMove(state, color, tokenId, state.turn.dice);
  if (!result.ok) return json(400, { error: result.reason });

  state.seq += 1;
  state.eventLog.push({ seq: state.seq, type: 'TOKEN_MOVED', color, ...result });

  if (!result.grantsExtraTurn) {
    const order = Object.keys(state.tokens);
    const nextIdx = (order.indexOf(color) + 1) % order.length;
    state.turn = { color: order[nextIdx], phase: 'ROLL', deadline: Date.now() + 20000, dice: null };
    state.consecutiveSixes = 0;
  } else {
    state.turn.phase = 'ROLL';
    state.turn.dice = null;
    state.turn.deadline = Date.now() + 20000;
  }

  await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));
  return json(200, { seq: state.seq, result, turn: state.turn });
}

export async function handleReconnect(ctx, req) {
  const { matchId, color, lastSeq = 0 } = await req.json();
  const raw = await ctx.kv.get(`match:${matchId}`);
  if (!raw) return json(404, { error: 'MATCH_NOT_FOUND' });

  const state = JSON.parse(raw);
  const session = state.players[color];
  if (!session) return json(404, { error: 'PLAYER_NOT_IN_MATCH' });

  const syncPayload = onPlayerReconnect(session, lastSeq, state, state.eventLog);
  await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));
  return json(200, syncPayload);
}
