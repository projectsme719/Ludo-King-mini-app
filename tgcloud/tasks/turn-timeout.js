import { evaluateTimeout, PLAYER_STATUS } from '../lib/reconnection.js';
import { getLegalMoves, applyMove, rollServerDice, FINISH_INDEX } from '../lib/ludo-engine.js';
import { settleMatch } from '../lib/economy.js';

export async function run(ctx, payload) {
  const { matchId, now = Date.now() } = payload || {};
  if (!matchId) return;

  const raw = await ctx.kv.get(`match:${matchId}`);
  if (!raw) return;

  const state = JSON.parse(raw);
  if (state.status === 'FINISHED') return;
  if (now < state.turn.deadline) return;

  const activeColor = state.turn.color;
  const session = state.players?.[activeColor];
  if (session) {
    evaluateTimeout(session, now);
  }

  // If human forfeited after max bot takeovers, award win to remaining human/opponent
  if (session?.status === PLAYER_STATUS.FORFEITED) {
    const remaining = Object.values(state.players || {}).find((p) => p.color !== activeColor);
    const winnerId = remaining?.userId ?? null;
    state.status = 'FINISHED';
    state.winnerId = winnerId;
    state.seq += 1;
    state.eventLog.push({ seq: state.seq, type: 'MATCH_FINISHED', reason: 'FORFEIT', winnerId });
    await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));

    if (ctx.db) {
      await settleMatch(ctx.db, {
        matchId,
        winnerId,
        playersByColor: state.players,
        prizePool: state.prizePool ?? (state.entryFee || 0) * 2,
      });
    }
    return;
  }

  const dice = state.turn.dice ?? rollServerDice();
  const legal = getLegalMoves(state.tokens[activeColor], dice, state.consecutiveSixes || 0);
  let moveResult = null;
  if (legal.length > 0) {
    moveResult = applyMove(state, activeColor, legal[0].tokenId, dice);
  }

  state.seq += 1;
  state.eventLog.push({ seq: state.seq, type: 'BOT_AUTO_TURN', color: activeColor, dice });

  const finishedAll =
    moveResult?.finishedAll ||
    (state.tokens[activeColor] || []).every((t) => t.progress === FINISH_INDEX);

  if (finishedAll) {
    const winnerId = session?.userId ?? null;
    state.status = 'FINISHED';
    state.winnerId = winnerId;
    state.seq += 1;
    state.eventLog.push({ seq: state.seq, type: 'MATCH_FINISHED', winnerId });
    await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));

    if (ctx.db) {
      await settleMatch(ctx.db, {
        matchId,
        winnerId,
        playersByColor: state.players,
        prizePool: state.prizePool ?? (state.entryFee || 0) * 2,
      });
    }
    return;
  }

  const order = Object.keys(state.tokens);
  const nextIdx = (order.indexOf(activeColor) + 1) % order.length;
  state.consecutiveSixes = 0;
  state.turn = { color: order[nextIdx], phase: 'ROLL', deadline: now + 20000, dice: null };

  await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));
}
