/**
 * Cancelación sin fondos.
 *
 * Una orden puede retirarse antes de que alguien la tome, y un comercio puede
 * abortarse mientras el escrow siga vacío (aún no hay sats en juego). Esto no
 * toca la cadena ni necesita timeout: solo cierra el comercio y retira la
 * orden del libro. Con sats fondeados se usa `cancelEscrow` tras el timeout.
 */
import {
  getAgreement,
  getOrder,
  getTrade,
  getTradeByOrder,
  nowIso,
  updateOrderStatus,
  updateTrade,
  type TradeRow,
} from '../storage/repositories';
import { findExactOutput, readEscrowOutputs } from '../escrow/verifyFunding';
import {
  cancelBodySchema,
  tradeEnvelopeSchema,
  type TradeEnvelope,
} from '../validation/schemas';
import type { TradeContext } from './context';
import { closeOrder } from './orders';
import { isTerminal } from './state';

/** Estados en los que el escrow todavía no ha recibido sats. */
const UNFUNDED_STATUSES: readonly TradeRow['status'][] = [
  'created',
  'taken',
  'escrow_derived',
];

const isUnfunded = (trade: TradeRow): boolean =>
  trade.fundingTxid === null && UNFUNDED_STATUSES.includes(trade.status);

const assertParty = (trade: TradeRow, pubkey: string): void => {
  if (pubkey !== trade.satsSellerPubkey && pubkey !== trade.fiatBuyerPubkey) {
    throw new Error('No participas en este comercio.');
  }
};

const counterpartyOf = (trade: TradeRow, self: string): string =>
  self === trade.satsSellerPubkey
    ? trade.fiatBuyerPubkey
    : trade.satsSellerPubkey;

function buildCancelEnvelope(
  trade: TradeRow,
  from: string,
  reason?: string
): TradeEnvelope {
  return tradeEnvelopeSchema.parse({
    v: 1,
    type: 'trade',
    tradeId: trade.id,
    orderId: trade.orderId,
    from,
    body: cancelBodySchema.parse({
      type: 'cancel',
      tradeId: trade.id,
      reason,
    }),
  });
}

/**
 * Retira una oferta aún no tomada. Si otra persona ya la tomó, se debe
 * cancelar el comercio desde su pantalla.
 */
export async function cancelOrder(
  ctx: TradeContext,
  orderId: string
): Promise<void> {
  const order = await getOrder(ctx.db, orderId);
  if (!order) throw new Error('Orden no encontrada en el dispositivo.');
  if (order.makerPubkey !== ctx.wallet.nostr.pubkey) {
    throw new Error('Solo el creador puede retirar la oferta.');
  }
  if (order.status !== 'pending') {
    throw new Error('La oferta ya no está pendiente en el libro.');
  }

  const trade = await getTradeByOrder(ctx.db, orderId);
  if (trade && !isTerminal(trade.status)) {
    throw new Error(
      'La orden ya fue tomada. Cancela el comercio desde su pantalla.'
    );
  }

  await closeOrder(ctx, orderId, 'canceled');
}

async function assertNoEscrowFunding(
  ctx: TradeContext,
  trade: TradeRow
): Promise<void> {
  if (trade.status !== 'escrow_derived') return;
  if (!ctx.client || typeof ctx.client.contract !== 'function') return;
  const stored = await getAgreement(ctx.db, trade.id);
  if (!stored) return;
  const outputs = await readEscrowOutputs(ctx.client, stored.agreement);
  if (findExactOutput(outputs, stored.agreement.sats)) {
    throw new Error(
      'El escrow ya tiene sats en el operador. Recuperarlos requiere el timeout del contrato.'
    );
  }
}

/**
 * Aborta un comercio sin sats en el escrow. Cualquiera de las dos partes puede
 * hacerlo y la contraparte recibe el aviso por DM; la cadena no se toca.
 */
export async function cancelUnfundedTrade(
  ctx: TradeContext,
  tradeId: string,
  reason?: string
): Promise<TradeRow> {
  const trade = await getTrade(ctx.db, tradeId);
  if (!trade) throw new Error('Comercio desconocido.');

  const self = ctx.wallet.nostr.pubkey;
  assertParty(trade, self);
  if (trade.status === 'cancelled') return trade;
  if (!isUnfunded(trade)) {
    throw new Error(
      'El escrow ya tiene sats. Recuperarlos requiere el timeout del contrato.'
    );
  }
  await assertNoEscrowFunding(ctx, trade);

  const stamp = nowIso();
  await updateTrade(ctx.db, trade.id, { status: 'cancelled' });
  await closeOrder(ctx, trade.orderId, 'canceled');
  try {
    await ctx.nostr.sendDirectMessage(
      counterpartyOf(trade, self),
      buildCancelEnvelope(trade, self, reason)
    );
  } catch {
    // El estado local ya es terminal; el aviso se puede reintentar a mano.
  }

  return { ...trade, status: 'cancelled', updatedAt: stamp };
}

/** La contraparte recibe el aviso y cierra su copia del comercio. */
export async function handleCancelEnvelope(
  ctx: TradeContext,
  envelope: TradeEnvelope,
  body: ReturnType<typeof cancelBodySchema.parse>
): Promise<TradeRow> {
  const trade = await getTrade(ctx.db, envelope.tradeId);
  if (!trade || trade.orderId !== envelope.orderId) {
    throw new Error('Comercio desconocido.');
  }
  if (
    envelope.from !== trade.satsSellerPubkey &&
    envelope.from !== trade.fiatBuyerPubkey
  ) {
    throw new Error('El aviso de cancelación no viene de una de las partes.');
  }
  if (body.tradeId !== trade.id) {
    throw new Error('La cancelación no corresponde a este comercio.');
  }
  if (trade.status === 'cancelled') return trade;
  if (!isUnfunded(trade)) {
    throw new Error('El comercio ya tiene sats en el escrow.');
  }
  await assertNoEscrowFunding(ctx, trade);

  const stamp = nowIso();
  await updateTrade(ctx.db, trade.id, { status: 'cancelled' });
  const order = await getOrder(ctx.db, trade.orderId);
  if (order && order.makerPubkey !== ctx.wallet.nostr.pubkey) {
    await updateOrderStatus(ctx.db, trade.orderId, 'canceled');
  } else {
    await closeOrder(ctx, trade.orderId, 'canceled');
  }

  return { ...trade, status: 'cancelled', updatedAt: stamp };
}
