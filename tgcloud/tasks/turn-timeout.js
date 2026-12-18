import { evaluateTimeout } from '../lib/reconnection.js';
import { getLegalMoves, applyMove, rollServerDice } from '../lib/ludo-engine.js';

export async function run(ctx, payload) {
  const { matchId, now = Date.now() } = payload || {};
  if (!matchId) return;

  const raw = await ctx.kv.get(`match:${matchId}`);
  if (!raw) return;

  const state = JSON.parse(raw);
  if (now < state.turn.deadline) return;

  const activeColor = state.turn.color;
  const session = state.players[activeColor];
  if (session) {
    evaluateTimeout(session, now);
  }

  const dice = state.turn.dice ?? rollServerDice();
  const legal = getLegalMoves(state.tokens[activeColor], dice, state.consecutiveSixes || 0);
  if (legal.length > 0) {
    applyMove(state, activeColor, legal[0].tokenId, dice);
  }

  const order = Object.keys(state.tokens);
  const nextIdx = (order.indexOf(activeColor) + 1) % order.length;
  state.seq += 1;
  state.consecutiveSixes = 0;
  state.turn = { color: order[nextIdx], phase: 'ROLL', deadline: now + 20000, dice: null };
  state.eventLog.push({ seq: state.seq, type: 'BOT_AUTO_TURN', color: activeColor, dice });

  await ctx.kv.put(`match:${matchId}`, JSON.stringify(state));
}
