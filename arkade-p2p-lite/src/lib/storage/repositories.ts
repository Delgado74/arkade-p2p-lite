/**
 * Repositorios de estado local. Solo datos públicos y de coordinación; ninguna
 * clave privada ni mnemonic pasa por aquí.
 */
import type { Order, OrderStatus } from '../validation/schemas';
import { escrowAgreementSchema, type EscrowAgreement } from '../escrow/agreement';
import type { TradeStatus } from '../trade/state';
import type { SqlExecutor } from './migrations';

export const nowIso = (): string => new Date().toISOString();

export type TradeRow = {
  id: string;
  orderId: string;
  satsSellerPubkey: string;
  fiatBuyerPubkey: string;
  sats: number;
  fiatAmount: string;
  currency: string;
  paymentMethod: string;
  status: TradeStatus;
  escrowAddress: string | null;
  escrowAgreementHash: string | null;
  contractProgramHash: string | null;
  sellerPayoutAddress: string | null;
  buyerPayoutAddress: string | null;
  fundingTxid: string | null;
  releaseTxid: string | null;
  cancelTxid: string | null;
  fundedAt: string | null;
  fiatSentAt: string | null;
  releasedAt: string | null;
  refundedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type TradeDbRow = {
  id: string;
  order_id: string;
  sats_seller_pubkey: string;
  fiat_buyer_pubkey: string;
  sats: number;
  fiat_amount: string;
  currency: string;
  payment_method: string;
  status: TradeStatus;
  escrow_address: string | null;
  escrow_agreement_hash: string | null;
  contract_program_hash: string | null;
  seller_payout_address: string | null;
  buyer_payout_address: string | null;
  funding_txid: string | null;
  release_txid: string | null;
  cancel_txid: string | null;
  funded_at: string | null;
  fiat_sent_at: string | null;
  released_at: string | null;
  refunded_at: string | null;
  created_at: string;
  updated_at: string;
};

const toTrade = (row: TradeDbRow): TradeRow => ({
  id: row.id,
  orderId: row.order_id,
  satsSellerPubkey: row.sats_seller_pubkey,
  fiatBuyerPubkey: row.fiat_buyer_pubkey,
  sats: row.sats,
  fiatAmount: row.fiat_amount,
  currency: row.currency,
  paymentMethod: row.payment_method,
  status: row.status,
  escrowAddress: row.escrow_address,
  escrowAgreementHash: row.escrow_agreement_hash,
  contractProgramHash: row.contract_program_hash,
  sellerPayoutAddress: row.seller_payout_address,
  buyerPayoutAddress: row.buyer_payout_address,
  fundingTxid: row.funding_txid,
  releaseTxid: row.release_txid,
  cancelTxid: row.cancel_txid,
  fundedAt: row.funded_at,
  fiatSentAt: row.fiat_sent_at,
  releasedAt: row.released_at,
  refundedAt: row.refunded_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

// Settings -----------------------------------------------------------------

export async function setSetting(
  db: SqlExecutor,
  key: string,
  value: string
): Promise<void> {
  await db.runAsync(
    'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ' +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value, ' +
      'updated_at = excluded.updated_at',
    [key, value, nowIso()]
  );
}

export async function getSetting(
  db: SqlExecutor,
  key: string
): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM settings WHERE key = ?',
    [key]
  );
  return row?.value ?? null;
}

export async function getAllSettings(
  db: SqlExecutor
): Promise<Record<string, string>> {
  const rows = await db.getAllAsync<{ key: string; value: string }>(
    'SELECT key, value FROM settings',
    []
  );
  return Object.fromEntries(rows.map(row => [row.key, row.value]));
}

// Orders -------------------------------------------------------------------

export async function upsertOrder(
  db: SqlExecutor,
  order: Order
): Promise<void> {
  const stamp = nowIso();
  await db.runAsync(
    'INSERT INTO orders (id, event_id, side, sats, fiat_amount, currency, ' +
      'payment_method, maker_pubkey, expires_at, status, raw_event, ' +
      'payout_address, created_at, updated_at) VALUES ' +
      '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT(id) DO UPDATE SET event_id = excluded.event_id, ' +
      'status = excluded.status, raw_event = excluded.raw_event, ' +
      'payout_address = COALESCE(orders.payout_address, excluded.payout_address), ' +
      'updated_at = excluded.updated_at',
    [
      order.id,
      order.eventId,
      order.side,
      order.sats,
      order.fiatAmount,
      order.currency,
      order.paymentMethod,
      order.makerPubkey,
      new Date(order.expiresAt * 1000).toISOString(),
      order.status,
      order.rawEvent,
      order.payoutAddress ?? null,
      stamp,
      stamp,
    ]
  );
}

export async function updateOrderStatus(
  db: SqlExecutor,
  id: string,
  status: OrderStatus
): Promise<void> {
  await db.runAsync('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?', [
    status,
    nowIso(),
    id,
  ]);
}

type OrderDbRow = {
  id: string;
  event_id: string;
  side: 'buy' | 'sell';
  sats: number;
  fiat_amount: string;
  currency: string;
  payment_method: string;
  maker_pubkey: string;
  expires_at: string;
  status: OrderStatus;
  raw_event: string;
  payout_address: string | null;
  created_at: string;
};

const toOrder = (row: OrderDbRow): Order => ({
  id: row.id,
  eventId: row.event_id,
  side: row.side,
  sats: row.sats,
  fiatAmount: row.fiat_amount,
  currency: row.currency as Order['currency'],
  paymentMethod: row.payment_method,
  makerPubkey: row.maker_pubkey,
  status: row.status,
  expiresAt: Math.floor(new Date(row.expires_at).getTime() / 1000),
  createdAt: Math.floor(new Date(row.created_at).getTime() / 1000),
  rawEvent: row.raw_event,
  payoutAddress: row.payout_address,
});

export async function listOrders(
  db: SqlExecutor,
  filter: { status?: OrderStatus; currency?: string; limit?: number } = {}
): Promise<Order[]> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.status) {
    where.push('status = ?');
    params.push(filter.status);
  }
  if (filter.currency) {
    where.push('currency = ?');
    params.push(filter.currency);
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  params.push(filter.limit ?? 100);
  const rows = await db.getAllAsync<OrderDbRow>(
    `SELECT * FROM orders ${clause} ORDER BY created_at DESC LIMIT ?`,
    params
  );
  return rows.map(toOrder);
}

export async function getOrder(
  db: SqlExecutor,
  id: string
): Promise<Order | null> {
  const row = await db.getFirstAsync<OrderDbRow>(
    'SELECT * FROM orders WHERE id = ?',
    [id]
  );
  return row ? toOrder(row) : null;
}

// Trades -------------------------------------------------------------------

export async function insertTrade(db: SqlExecutor, trade: TradeRow): Promise<void> {
  await db.runAsync(
    'INSERT INTO trades (id, order_id, sats_seller_pubkey, fiat_buyer_pubkey, ' +
      'sats, fiat_amount, currency, payment_method, status, escrow_address, ' +
      'escrow_agreement_hash, contract_program_hash, seller_payout_address, ' +
      'buyer_payout_address, funding_txid, ' +
      'release_txid, cancel_txid, funded_at, fiat_sent_at, released_at, ' +
      'refunded_at, created_at, updated_at) VALUES ' +
      '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      trade.id,
      trade.orderId,
      trade.satsSellerPubkey,
      trade.fiatBuyerPubkey,
      trade.sats,
      trade.fiatAmount,
      trade.currency,
      trade.paymentMethod,
      trade.status,
      trade.escrowAddress,
      trade.escrowAgreementHash,
      trade.contractProgramHash,
      trade.sellerPayoutAddress,
      trade.buyerPayoutAddress,
      trade.fundingTxid,
      trade.releaseTxid,
      trade.cancelTxid,
      trade.fundedAt,
      trade.fiatSentAt,
      trade.releasedAt,
      trade.refundedAt,
      trade.createdAt,
      trade.updatedAt,
    ]
  );
}

export async function getTrade(
  db: SqlExecutor,
  id: string
): Promise<TradeRow | null> {
  const row = await db.getFirstAsync<TradeDbRow>(
    'SELECT * FROM trades WHERE id = ?',
    [id]
  );
  return row ? toTrade(row) : null;
}

/** Para el maker no conoce el trade id hasta que llega el take. */
export async function getTradeByOrder(
  db: SqlExecutor,
  orderId: string
): Promise<TradeRow | null> {
  const row = await db.getFirstAsync<TradeDbRow>(
    'SELECT * FROM trades WHERE order_id = ? ORDER BY created_at DESC LIMIT 1',
    [orderId]
  );
  return row ? toTrade(row) : null;
}

export async function listTrades(
  db: SqlExecutor,
  status?: TradeStatus
): Promise<TradeRow[]> {
  const rows = status
    ? await db.getAllAsync<TradeDbRow>(
        'SELECT * FROM trades WHERE status = ? ORDER BY created_at DESC',
        [status]
      )
    : await db.getAllAsync<TradeDbRow>(
        'SELECT * FROM trades ORDER BY created_at DESC',
        []
      );
  return rows.map(toTrade);
}

const TRADE_UPDATE_COLUMNS = {
  sellerPayoutAddress: 'seller_payout_address',
  buyerPayoutAddress: 'buyer_payout_address',
  fundingTxid: 'funding_txid',
  releaseTxid: 'release_txid',
  cancelTxid: 'cancel_txid',
  fundedAt: 'funded_at',
  fiatSentAt: 'fiat_sent_at',
  releasedAt: 'released_at',
  refundedAt: 'refunded_at',
} as const;

type TradeUpdateKey = keyof typeof TRADE_UPDATE_COLUMNS;

export type TradePatch = Partial<
  Pick<
    TradeRow,
    | 'status'
    | 'escrowAddress'
    | 'escrowAgreementHash'
    | 'contractProgramHash'
    | TradeUpdateKey
  >
>;

export async function updateTrade(
  db: SqlExecutor,
  id: string,
  patch: TradePatch
): Promise<void> {
  const assignments: string[] = [];
  const params: (string | number | null)[] = [];

  if (patch.status !== undefined) {
    assignments.push('status = ?');
    params.push(patch.status);
  }
  if (patch.escrowAddress !== undefined) {
    assignments.push('escrow_address = ?');
    params.push(patch.escrowAddress);
  }
  if (patch.escrowAgreementHash !== undefined) {
    assignments.push('escrow_agreement_hash = ?');
    params.push(patch.escrowAgreementHash);
  }
  if (patch.contractProgramHash !== undefined) {
    assignments.push('contract_program_hash = ?');
    params.push(patch.contractProgramHash);
  }
  for (const [key, column] of Object.entries(TRADE_UPDATE_COLUMNS) as [
    TradeUpdateKey,
    string,
  ][]) {
    const value = patch[key];
    if (value !== undefined) {
      assignments.push(`${column} = ?`);
      params.push(value);
    }
  }
  if (assignments.length === 0) return;

  assignments.push('updated_at = ?');
  params.push(nowIso());
  params.push(id);
  await db.runAsync(
    `UPDATE trades SET ${assignments.join(', ')} WHERE id = ?`,
    params
  );
}

// Escrow agreements --------------------------------------------------------

export async function saveAgreement(
  db: SqlExecutor,
  tradeId: string,
  agreement: EscrowAgreement,
  parametersJson: string,
  paramsHash: string,
  payout: { seller: string; buyer: string },
  escrowAddress: string
): Promise<void> {
  await db.runAsync(
    'INSERT OR REPLACE INTO escrow_agreements (trade_id, version, network, ' +
      'program_hash, sats_seller_nostr_pubkey, fiat_buyer_nostr_pubkey, ' +
      'sats_seller_arkade_pubkey, fiat_buyer_arkade_pubkey, ' +
      'release_authority_pubkey, seller_payout_script, buyer_payout_script, ' +
      'sats, timeout_at, operator_url, emulator_url, operator_exit_delay, ' +
      'operator_server_key, emulator_key, release_message_text, ' +
      'release_message_hash, oracle_message_hash, parameters_json, ' +
      'parameters_hash, address, created_at, arbiter_arkade_pubkeys, ' +
      'resolve_message_text, resolve_message_hash, resolve_oracle_hash) VALUES ' +
      '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      tradeId,
      agreement.version,
      agreement.network,
      agreement.programHash,
      agreement.satsSellerNostrPubkey,
      agreement.fiatBuyerNostrPubkey,
      agreement.satsSellerArkadePubkey,
      agreement.fiatBuyerArkadePubkey,
      agreement.releaseAuthorityPubkey,
      payout.seller,
      payout.buyer,
      agreement.sats,
      agreement.timeoutAt,
      agreement.operatorUrl,
      agreement.emulatorUrl,
      agreement.operatorExitDelay,
      agreement.operatorServerKey,
      agreement.emulatorKey,
      agreement.releaseMessageText,
      agreement.releaseMessageHash,
      agreement.oracleMessageHash,
      parametersJson,
      paramsHash,
      escrowAddress,
      nowIso(),
      JSON.stringify(agreement.arbiterArkadePubkeys),
      agreement.resolveMessageText,
      agreement.resolveMessageHash,
      agreement.resolveOracleHash,
    ]
  );
}

export type StoredAgreement = {
  tradeId: string;
  address: string;
  parametersJson: string;
  parametersHash: string;
  sellerPayoutScript: string;
  buyerPayoutScript: string;
  agreement: EscrowAgreement;
};

type AgreementDbRow = {
  trade_id: string;
  address: string;
  parameters_json: string;
  parameters_hash: string;
  seller_payout_script: string;
  buyer_payout_script: string;
};

export async function getAgreement(
  db: SqlExecutor,
  tradeId: string
): Promise<StoredAgreement | null> {
  const row = await db.getFirstAsync<AgreementDbRow>(
    'SELECT trade_id, address, parameters_json, parameters_hash, ' +
      'seller_payout_script, buyer_payout_script ' +
      'FROM escrow_agreements WHERE trade_id = ?',
    [tradeId]
  );
  if (!row) return null;
  return {
    tradeId: row.trade_id,
    address: row.address,
    parametersJson: row.parameters_json,
    parametersHash: row.parameters_hash,
    sellerPayoutScript: row.seller_payout_script,
    buyerPayoutScript: row.buyer_payout_script,
    agreement: escrowAgreementSchema.parse(JSON.parse(row.parameters_json)),
  };
}

// Messages, idempotency, cursors, outbox -----------------------------------

export async function saveMessage(
  db: SqlExecutor,
  message: {
    eventId: string;
    tradeId: string;
    authorPubkey: string;
    kind: number;
    content: string;
    createdAt: string;
  }
): Promise<boolean> {
  const result = (await db.runAsync(
    'INSERT OR IGNORE INTO messages (event_id, trade_id, author_pubkey, ' +
      'kind, content, created_at, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      message.eventId,
      message.tradeId,
      message.authorPubkey,
      message.kind,
      message.content,
      message.createdAt,
      nowIso(),
    ]
  )) as { changes?: number };
  return (result?.changes ?? 0) > 0;
}

export async function listMessages(
  db: SqlExecutor,
  tradeId: string
): Promise<
  { eventId: string; authorPubkey: string; kind: number; content: string; createdAt: string }[]
> {
  const rows = await db.getAllAsync<{
    event_id: string;
    author_pubkey: string;
    kind: number;
    content: string;
    created_at: string;
  }>(
    'SELECT event_id, author_pubkey, kind, content, created_at FROM messages ' +
      'WHERE trade_id = ? ORDER BY created_at ASC',
    [tradeId]
  );
  return rows.map(row => ({
    eventId: row.event_id,
    authorPubkey: row.author_pubkey,
    kind: row.kind,
    content: row.content,
    createdAt: row.created_at,
  }));
}

/**
 * Mensajes más recientes de todos los comercios, para la bandeja de entrada.
 * La pantalla filtra los que son chat; aquí no se interpreta el contenido.
 */
export async function listRecentMessages(
  db: SqlExecutor,
  limit = 500
): Promise<
  { tradeId: string; eventId: string; authorPubkey: string; content: string; createdAt: string }[]
> {
  const rows = await db.getAllAsync<{
    trade_id: string;
    event_id: string;
    author_pubkey: string;
    content: string;
    created_at: string;
  }>(
    'SELECT trade_id, event_id, author_pubkey, content, created_at ' +
      'FROM messages ORDER BY created_at DESC LIMIT ?',
    [limit]
  );
  return rows.map(row => ({
    tradeId: row.trade_id,
    eventId: row.event_id,
    authorPubkey: row.author_pubkey,
    content: row.content,
    createdAt: row.created_at,
  }));
}

export async function hasProcessedEvent(
  db: SqlExecutor,
  eventId: string
): Promise<boolean> {
  const row = await db.getFirstAsync<{ event_id: string }>(
    'SELECT event_id FROM processed_events WHERE event_id = ?',
    [eventId]
  );
  return row !== null;
}

export async function markProcessedEvent(
  db: SqlExecutor,
  eventId: string,
  kind: number,
  tradeId: string | null
): Promise<void> {
  await db.runAsync(
    'INSERT OR IGNORE INTO processed_events (event_id, kind, trade_id, ' +
      'processed_at) VALUES (?, ?, ?, ?)',
    [eventId, kind, tradeId, nowIso()]
  );
}

export async function getCursor(
  db: SqlExecutor,
  name: string
): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM cursors WHERE name = ?',
    [name]
  );
  return row?.value ?? null;
}

export async function setCursor(
  db: SqlExecutor,
  name: string,
  value: string
): Promise<void> {
  await db.runAsync(
    'INSERT INTO cursors (name, value, updated_at) VALUES (?, ?, ?) ' +
      'ON CONFLICT(name) DO UPDATE SET value = excluded.value, ' +
      'updated_at = excluded.updated_at',
    [name, value, nowIso()]
  );
}

export async function enqueueOutbox(
  db: SqlExecutor,
  eventId: string,
  payload: string
): Promise<void> {
  const stamp = nowIso();
  await db.runAsync(
    'INSERT INTO outbox (event_id, payload, status, attempts, ' +
      'next_attempt_at, created_at) VALUES (?, ?, ?, 0, ?, ?)',
    [eventId, payload, 'pending', stamp, stamp]
  );
}

export async function listDueOutbox(
  db: SqlExecutor,
  limit = 20
): Promise<{ id: number; eventId: string; payload: string; attempts: number }[]> {
  const rows = await db.getAllAsync<{
    id: number;
    event_id: string;
    payload: string;
    attempts: number;
  }>(
    "SELECT id, event_id, payload, attempts FROM outbox " +
      "WHERE status = 'pending' AND next_attempt_at <= ? " +
      'ORDER BY next_attempt_at ASC LIMIT ?',
    [nowIso(), limit]
  );
  return rows.map(row => ({
    id: row.id,
    eventId: row.event_id,
    payload: row.payload,
    attempts: row.attempts,
  }));
}

export async function markOutbox(
  db: SqlExecutor,
  id: number,
  status: 'pending' | 'sent' | 'failed',
  attempts: number,
  nextAttemptAt: string
): Promise<void> {
  await db.runAsync(
    'UPDATE outbox SET status = ?, attempts = ?, next_attempt_at = ? WHERE id = ?',
    [status, attempts, nextAttemptAt, id]
  );
}
