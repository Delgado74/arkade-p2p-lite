/**
 * SQL del esquema local. Las tablas son no secretas: claves privadas y mnemonic
 * viven en el vault, nunca aquí.
 *
 * Nota: `expo-sqlite` ejecuta una migración por versión; cada sentencia se
 * separa con `;` y se aplica en orden.
 */
export const SCHEMA_VERSION = 3;

export const MIGRATION_001 = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wallet_profiles (
  id TEXT PRIMARY KEY,
  nostr_pubkey TEXT NOT NULL,
  arkade_pubkey TEXT NOT NULL,
  arkade_address TEXT NOT NULL,
  created_at TEXT NOT NULL,
  backup_confirmed_at TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy','sell')),
  sats INTEGER NOT NULL CHECK (sats >= 500),
  fiat_amount TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('CUP','USD','EUR')),
  payment_method TEXT NOT NULL,
  maker_pubkey TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','in-progress','success','canceled','expired')),
  raw_event TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_status_expires
  ON orders (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_orders_maker ON orders (maker_pubkey);
CREATE INDEX IF NOT EXISTS idx_orders_currency ON orders (currency);

CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  sats_seller_pubkey TEXT NOT NULL,
  fiat_buyer_pubkey TEXT NOT NULL,
  sats INTEGER NOT NULL CHECK (sats >= 500),
  fiat_amount TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('CUP','USD','EUR')),
  payment_method TEXT NOT NULL,
  status TEXT NOT NULL,
  escrow_address TEXT,
  escrow_agreement_hash TEXT,
  contract_program_hash TEXT,
  funding_txid TEXT,
  release_txid TEXT,
  cancel_txid TEXT,
  funded_at TEXT,
  fiat_sent_at TEXT,
  released_at TEXT,
  refunded_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trades_status ON trades (status);
CREATE INDEX IF NOT EXISTS idx_trades_order ON trades (order_id);
CREATE INDEX IF NOT EXISTS idx_trades_seller ON trades (sats_seller_pubkey);
CREATE INDEX IF NOT EXISTS idx_trades_buyer ON trades (fiat_buyer_pubkey);

CREATE TABLE IF NOT EXISTS escrow_agreements (
  trade_id TEXT PRIMARY KEY REFERENCES trades(id),
  version INTEGER NOT NULL,
  network TEXT NOT NULL,
  program_hash TEXT NOT NULL,
  sats_seller_nostr_pubkey TEXT NOT NULL,
  fiat_buyer_nostr_pubkey TEXT NOT NULL,
  sats_seller_arkade_pubkey TEXT NOT NULL,
  fiat_buyer_arkade_pubkey TEXT NOT NULL,
  release_authority_pubkey TEXT NOT NULL,
  seller_payout_script TEXT NOT NULL,
  buyer_payout_script TEXT NOT NULL,
  sats INTEGER NOT NULL,
  timeout_at INTEGER NOT NULL,
  operator_url TEXT NOT NULL,
  emulator_url TEXT NOT NULL,
  operator_exit_delay INTEGER NOT NULL,
  operator_server_key TEXT NOT NULL,
  emulator_key TEXT NOT NULL,
  release_message_text TEXT NOT NULL,
  release_message_hash TEXT NOT NULL,
  oracle_message_hash TEXT NOT NULL,
  parameters_json TEXT NOT NULL,
  parameters_hash TEXT NOT NULL,
  address TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  event_id TEXT PRIMARY KEY,
  trade_id TEXT NOT NULL REFERENCES trades(id),
  author_pubkey TEXT NOT NULL,
  kind INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_trade
  ON messages (trade_id, created_at);

CREATE TABLE IF NOT EXISTS processed_events (
  event_id TEXT PRIMARY KEY,
  kind INTEGER NOT NULL,
  trade_id TEXT,
  processed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outbox_status
  ON outbox (status, next_attempt_at);

CREATE TABLE IF NOT EXISTS cursors (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

/**
 * v2: direcciones externas. La billetera de la app solo firma; los sats del
 * escrow se fondean y se cobran en billeteras indicadas por cada parte.
 */
export const MIGRATION_002 = `
ALTER TABLE orders ADD COLUMN payout_address TEXT;
ALTER TABLE trades ADD COLUMN seller_payout_address TEXT;
ALTER TABLE trades ADD COLUMN buyer_payout_address TEXT;
`;

/**
 * v3: panel de árbitros y disputa. Las columnas del acuerdo son redundantes a
 * propósito: `parameters_json` sigue siendo la fuente de verdad, pero tenerlas
 * aparte permite consultar la disputa sin revivir el JSON.
 */
export const MIGRATION_003 = `
ALTER TABLE escrow_agreements ADD COLUMN arbiter_arkade_pubkeys TEXT;
ALTER TABLE escrow_agreements ADD COLUMN resolve_message_text TEXT;
ALTER TABLE escrow_agreements ADD COLUMN resolve_message_hash TEXT;
ALTER TABLE escrow_agreements ADD COLUMN resolve_oracle_hash TEXT;
ALTER TABLE trades ADD COLUMN resolve_txid TEXT;
ALTER TABLE trades ADD COLUMN dispute_opened_at TEXT;
ALTER TABLE trades ADD COLUMN dispute_arbiter_pubkey TEXT;

CREATE TABLE IF NOT EXISTS arbiter_list_cache (
  npub TEXT PRIMARY KEY,
  arkade_pubkey TEXT NOT NULL,
  name TEXT NOT NULL,
  list_version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  maintainer_pubkey TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_arbiter_list_version
  ON arbiter_list_cache (list_version);
`;
