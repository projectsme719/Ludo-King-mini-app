import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FINISH_INDEX,
  toGlobalTrackIndex,
  createInitialTokens,
  getLegalMoves,
  applyMove,
} from '../tgcloud/lib/ludo-engine.js';

test('toGlobalTrackIndex maps relative positions around 52-cell loop', () => {
  assert.equal(toGlobalTrackIndex('red', 1), 0);
  assert.equal(toGlobalTrackIndex('green', 1), 13);
  assert.equal(toGlobalTrackIndex('red', 51), 50);
  assert.equal(toGlobalTrackIndex('red', 52), null);
  assert.equal(toGlobalTrackIndex('red', 0), null);
});

test('getLegalMoves enforces yard exit on 6 and three-sixes rule', () => {
  const tokens = createInitialTokens(['red']);
  assert.equal(getLegalMoves(tokens.red, 5, 0).length, 0);
  const movesOnSix = getLegalMoves(tokens.red, 6, 0);
  assert.equal(movesOnSix.length, 4);
  assert.equal(movesOnSix[0].unlocksYard, true);
  assert.equal(getLegalMoves(tokens.red, 6, 3).length, 0);
});

test('applyMove captures opponent token on non-safe cell and grants extra turn', () => {
  const state = {
    consecutiveSixes: 0,
    tokens: {
      red: [{ id: 'red_0', progress: 1 }, { id: 'red_1', progress: 0 }, { id: 'red_2', progress: 0 }, { id: 'red_3', progress: 0 }],
      yellow: [{ id: 'yellow_0', progress: 16 }, { id: 'yellow_1', progress: 0 }, { id: 'yellow_2', progress: 0 }, { id: 'yellow_3', progress: 0 }],
    },
  };

  // red_0 at rel 1 -> global 0 (safe); move +2 to rel 3 -> global 2 (not safe)
  // yellow_0 at rel 16 -> global (26 + 15) % 52 = 41; instead place yellow_0 at rel 30 -> global (26 + 29) % 52 = 3
  state.tokens.yellow[0].progress = 30;

  const res = applyMove(state, 'red', 'red_0', 2);
  assert.equal(res.ok, true);
  assert.equal(res.captures.length, 1);
  assert.equal(res.captures[0].tokenId, 'yellow_0');
  assert.equal(state.tokens.yellow[0].progress, 0);
  assert.equal(res.grantsExtraTurn, true);
});

test('applyMove respects safe cells and finish boundary', () => {
  const state = {
    consecutiveSixes: 0,
    tokens: {
      red: [{ id: 'red_0', progress: 55 }, { id: 'red_1', progress: FINISH_INDEX }, { id: 'red_2', progress: FINISH_INDEX }, { id: 'red_3', progress: FINISH_INDEX }],
      yellow: [{ id: 'yellow_0', progress: 0 }],
    },
  };

  // Overshoot FINISH_INDEX (55 + 4 = 59 > 57) is illegal
  assert.equal(applyMove(state, 'red', 'red_0', 4).ok, false);

  // Exact finish (55 + 2 = 57) finishes match
  const finishRes = applyMove(state, 'red', 'red_0', 2);
  assert.equal(finishRes.ok, true);
  assert.equal(finishRes.finishedAll, true);
});
