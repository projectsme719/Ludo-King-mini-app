import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAYER_STATUS,
  createPlayerSession,
  onPlayerDisconnect,
  evaluateTimeout,
  onPlayerReconnect,
} from '../tgcloud/lib/reconnection.js';

test('reconnection lifecycle transitions through GRACE_PERIOD, BOT_FALLBACK, and FORFEITED', () => {
  const session = createPlayerSession(1001, 'red', 1000);
  assert.equal(session.status, PLAYER_STATUS.CONNECTED);

  onPlayerDisconnect(session, 10000);
  assert.equal(session.status, PLAYER_STATUS.GRACE_PERIOD);
  assert.equal(session.graceDeadline, 11000);

  evaluateTimeout(session, 11000, 2);
  assert.equal(session.status, PLAYER_STATUS.BOT_FALLBACK);
  assert.equal(session.botTakeoverCount, 1);

  session.status = PLAYER_STATUS.GRACE_PERIOD;
  session.graceDeadline = 12000;
  evaluateTimeout(session, 12000, 2);
  assert.equal(session.status, PLAYER_STATUS.FORFEITED);
});

test('onPlayerReconnect returns DELTA for small gap and SNAPSHOT for large gap', () => {
  const session = createPlayerSession(1001, 'red');
  onPlayerDisconnect(session, 1000);

  const events = Array.from({ length: 5 }, (_, i) => ({ seq: i + 1, type: 'DICE_ROLLED' }));
  const state = { seq: 5, turn: { color: 'red', phase: 'ROLL' } };

  const deltaSync = onPlayerReconnect(session, 2, state, events);
  assert.equal(session.status, PLAYER_STATUS.CONNECTED);
  assert.equal(deltaSync.syncMode, 'DELTA');
  assert.equal(deltaSync.events.length, 3);
  assert.equal(deltaSync.snapshot, null);

  const bigLog = Array.from({ length: 60 }, (_, i) => ({ seq: i + 1, type: 'TOKEN_MOVED' }));
  const snapSync = onPlayerReconnect(session, 1, { seq: 60, turn: state.turn }, bigLog);
  assert.equal(snapSync.syncMode, 'SNAPSHOT');
  assert.ok(snapSync.snapshot);
});
