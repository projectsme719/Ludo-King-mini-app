export const COLORS = ['red', 'green', 'yellow', 'blue'];
export const MAIN_TRACK_LENGTH = 52;
export const HOME_STRETCH_LENGTH = 5;
export const FINISH_INDEX = 57; // 0 = yard, 1..51 = main track relative, 52..56 = home stretch, 57 = home/finished

// Start offsets on the 52-cell shared loop for each color
export const COLOR_START_OFFSET = {
  red: 0,
  green: 13,
  yellow: 26,
  blue: 39,
};

// Standard Ludo safe cells on the 52-cell track (0-indexed)
export const SAFE_TRACK_INDICES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export function rollServerDice() {
  if (globalThis.crypto?.getRandomValues) {
    const arr = new Uint32Array(1);
    const maxUnbiased = Math.floor(0x100000000 / 6) * 6;
    let value = 0;
    do {
      globalThis.crypto.getRandomValues(arr);
      value = arr[0];
    } while (value >= maxUnbiased);
    return (value % 6) + 1;
  }
  return Math.floor(Math.random() * 6) + 1;
}

export function toGlobalTrackIndex(color, relPos) {
  if (relPos < 1 || relPos > 51) return null;
  const start = COLOR_START_OFFSET[color];
  return (start + relPos - 1) % MAIN_TRACK_LENGTH;
}

export function createInitialTokens(colors = COLORS) {
  const tokens = {};
  for (const color of colors) {
    tokens[color] = [
      { id: `${color}_0`, progress: 0 },
      { id: `${color}_1`, progress: 0 },
      { id: `${color}_2`, progress: 0 },
      { id: `${color}_3`, progress: 0 },
    ];
  }
  return tokens;
}

export function getLegalMoves(colorTokens, diceValue, consecutiveSixes = 0) {
  if (consecutiveSixes >= 3) return [];
  const legal = [];
  for (const token of colorTokens) {
    if (token.progress === FINISH_INDEX) continue;
    if (token.progress === 0) {
      if (diceValue === 6) {
        legal.push({ tokenId: token.id, from: 0, to: 1, unlocksYard: true });
      }
      continue;
    }
    const next = token.progress + diceValue;
    if (next <= FINISH_INDEX) {
      legal.push({ tokenId: token.id, from: token.progress, to: next, unlocksYard: false });
    }
  }
  return legal;
}

export function applyMove(state, color, tokenId, diceValue) {
  const colorTokens = state.tokens[color];
  const legalMoves = getLegalMoves(colorTokens, diceValue, state.consecutiveSixes || 0);
  const move = legalMoves.find((m) => m.tokenId === tokenId);
  if (!move) {
    return { ok: false, reason: 'ILLEGAL_MOVE' };
  }

  const token = colorTokens.find((t) => t.id === tokenId);
  token.progress = move.to;

  const captures = [];
  const targetGlobal = toGlobalTrackIndex(color, move.to);

  if (targetGlobal !== null && !SAFE_TRACK_INDICES.has(targetGlobal)) {
    for (const otherColor of COLORS) {
      if (otherColor === color || !state.tokens[otherColor]) continue;
      for (const otherToken of state.tokens[otherColor]) {
        const otherGlobal = toGlobalTrackIndex(otherColor, otherToken.progress);
        if (otherGlobal === targetGlobal) {
          otherToken.progress = 0;
          captures.push({ color: otherColor, tokenId: otherToken.id });
        }
      }
    }
  }

  const finishedAll = colorTokens.every((t) => t.progress === FINISH_INDEX);
  const grantsExtraTurn = diceValue === 6 || captures.length > 0 || move.to === FINISH_INDEX;

  return {
    ok: true,
    move,
    captures,
    finishedAll,
    grantsExtraTurn,
  };
}
