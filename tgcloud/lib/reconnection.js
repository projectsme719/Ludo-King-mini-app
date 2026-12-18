// Turn-based reconnection & bot-fallback state machine

export const PLAYER_STATUS = {
  CONNECTED: 'CONNECTED',
  GRACE_PERIOD: 'GRACE_PERIOD',
  BOT_FALLBACK: 'BOT_FALLBACK',
  FORFEITED: 'FORFEITED',
};

export function createPlayerSession(userId, color, graceMs = 25000) {
  return {
    userId,
    color,
    status: PLAYER_STATUS.CONNECTED,
    lastSeqAcked: 0,
    disconnectedAt: null,
    graceDeadline: null,
    graceMs,
    botTakeoverCount: 0,
  };
}

export function onPlayerDisconnect(session, now = Date.now()) {
  if (session.status === PLAYER_STATUS.FORFEITED) return session;
  session.status = PLAYER_STATUS.GRACE_PERIOD;
  session.disconnectedAt = now;
  session.graceDeadline = now + session.graceMs;
  return session;
}

export function evaluateTimeout(session, now = Date.now(), maxBotTakeovers = 3) {
  if (session.status === PLAYER_STATUS.GRACE_PERIOD && now >= session.graceDeadline) {
    session.botTakeoverCount += 1;
    if (session.botTakeoverCount >= maxBotTakeovers) {
      session.status = PLAYER_STATUS.FORFEITED;
    } else {
      session.status = PLAYER_STATUS.BOT_FALLBACK;
    }
  }
  return session;
}

export function onPlayerReconnect(session, clientLastSeq, matchState, eventLog) {
  session.status = PLAYER_STATUS.CONNECTED;
  session.disconnectedAt = null;
  session.graceDeadline = null;

  const deltaEvents = eventLog.filter((evt) => evt.seq > clientLastSeq);
  const useSnapshot = deltaEvents.length === 0 || deltaEvents.length > 50;

  return {
    syncMode: useSnapshot ? 'SNAPSHOT' : 'DELTA',
    seq: matchState.seq,
    turn: matchState.turn,
    events: useSnapshot ? [] : deltaEvents,
    snapshot: useSnapshot ? matchState : null,
  };
}
