-- SQLite schema for Telegram Serverless (tgcloud) Ludo King Mini App
-- Note: Avoid FOREIGN KEY constraints per tgcloud SQLite migration guidance; enforce integrity in application/service layer.

CREATE TABLE IF NOT EXISTS users (
  telegram_id INTEGER PRIMARY KEY,
  username TEXT,
  first_name TEXT NOT NULL,
  last_name TEXT,
  language_code TEXT,
  coins INTEGER NOT NULL DEFAULT 1000,
  gems INTEGER NOT NULL DEFAULT 0,
  xp INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_users_coins ON users (coins DESC);
CREATE INDEX IF NOT EXISTS idx_users_level_xp ON users (level DESC, xp DESC);

CREATE TABLE IF NOT EXISTS matches (
  match_id TEXT PRIMARY KEY,
  mode TEXT NOT NULL, -- '2p' | '4p' | 'private'
  status TEXT NOT NULL DEFAULT 'ACTIVE', -- 'WAITING' | 'ACTIVE' | 'FINISHED' | 'CANCELLED'
  entry_fee INTEGER NOT NULL DEFAULT 0,
  prize_pool INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL DEFAULT 0,
  winner_telegram_id INTEGER,
  state_json TEXT NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_matches_status_created ON matches (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_matches_winner ON matches (winner_telegram_id);

CREATE TABLE IF NOT EXISTS match_players (
  match_id TEXT NOT NULL,
  telegram_id INTEGER NOT NULL,
  color TEXT NOT NULL, -- 'red' | 'green' | 'yellow' | 'blue'
  is_bot INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'CONNECTED', -- 'CONNECTED' | 'GRACE_PERIOD' | 'BOT_FALLBACK' | 'FORFEITED'
  last_seq_acked INTEGER NOT NULL DEFAULT 0,
  bot_takeover_count INTEGER NOT NULL DEFAULT 0,
  payout INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, telegram_id)
);

CREATE INDEX IF NOT EXISTS idx_match_players_telegram ON match_players (telegram_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS match_events (
  match_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  event_type TEXT NOT NULL, -- 'DICE_ROLLED' | 'TOKEN_MOVED' | 'BOT_AUTO_TURN' | 'PLAYER_RECONNECTED' | 'MATCH_FINISHED'
  actor_color TEXT,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (match_id, seq)
);

CREATE TABLE IF NOT EXISTS coin_ledger (
  ledger_id TEXT PRIMARY KEY,
  telegram_id INTEGER NOT NULL,
  match_id TEXT,
  delta_coins INTEGER NOT NULL,
  reason TEXT NOT NULL, -- 'WELCOME_BONUS' | 'ENTRY_FEE' | 'MATCH_WIN' | 'REFUND' | 'IAP'
  idempotency_key TEXT UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_coin_ledger_telegram ON coin_ledger (telegram_id, created_at DESC);
