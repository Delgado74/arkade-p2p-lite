/**
 * Aviso de pago fiat (US3).
 *
 * El comprador de fiat declara que pagó. No mueve sats y no prueba el pago:
 * el vendedor debe comprobarlo en su banco o billetera antes de liberar.
 */
import {
  getTrade,
  nowIso,
  updateTrade,
  type TradeRow,
} from '../storage/repositories';
import { assertTransition } from './state';
import type { TradeContext } from './context';
import {
  fiatSentBodySchema,
  tradeEnvelopeSchema,
  type TradeEnvelope,
} from '../validation/schemas';

export type FiatSentEnvelope = TradeEnvelope;

export function buildFiatSentEnvelope(
  trade: TradeRow,
  from: string
): FiatSentEnvelope {
  return tradeEnvelopeSchema.parse({
    v: 1,
    type: 'trade',
    tradeId: trade.id,
    orderId: trade.orderId,
    from,
    body: fiatSentBodySchema.parse({
      type: 'fiat_sent',
      tradeId: trade.id,
      fiatAmount: trade.fiatAmount,
      currency: trade.currency,
      paymentMethod: trade.paymentMethod,
    }),
  });
}

/** El comprador de fiat avisa al vendedor de sats que ya pagó. */
export async function markFiatSent(
  ctx: TradeContext,
  tradeId: string
): Promise<TradeRow> {
  const trade = await getTrade(ctx.db, tradeId);
  if (!trade) throw new Error('Comercio desconocido.');
  if (trade.fiatBuyerPubkey !== ctx.wallet.nostr.pubkey) {
    throw new Error('Solo el comprador de fiat puede avisar el pago.');
  }

  if (trade.status === 'fiat_sent') {
    await ctx.nostr.sendDirectMessage(
      trade.satsSellerPubkey,
      buildFiatSentEnvelope(trade, ctx.wallet.nostr.pubkey)
    );
    return trade;
  }

  assertTransition(trade.status, 'fiat_sent');

  const stamp = nowIso();
  await updateTrade(ctx.db, trade.id, {
    status: 'fiat_sent',
    fiatSentAt: stamp,
  });
  await ctx.nostr.sendDirectMessage(
    trade.satsSellerPubkey,
    buildFiatSentEnvelope(trade, ctx.wallet.nostr.pubkey)
  );

  return {
    ...trade,
    status: 'fiat_sent',
    fiatSentAt: stamp,
    updatedAt: stamp,
  };
}

/**
 * El vendedor de sats recibe el aviso. Se registra el estado para que la UI
 * pida confirmar el pago antes de liberar; el aviso por sí solo no libera.
 */
export async function handleFiatSentEnvelope(
  ctx: TradeContext,
  envelope: TradeEnvelope,
  body: ReturnType<typeof fiatSentBodySchema.parse>
): Promise<TradeRow> {
  const trade = await getTrade(ctx.db, envelope.tradeId);
  if (!trade || trade.orderId !== envelope.orderId) {
    throw new Error('Comercio desconocido.');
  }
  if (envelope.from !== trade.fiatBuyerPubkey) {
    throw new Error('Solo el comprador de fiat puede avisar el pago.');
  }
  if (body.fiatAmount !== trade.fiatAmount || body.currency !== trade.currency) {
    throw new Error('El aviso de pago no coincide con el comercio.');
  }

  if (trade.status === 'fiat_sent') return trade;
  assertTransition(trade.status, 'fiat_sent');

  const stamp = nowIso();
  await updateTrade(ctx.db, trade.id, {
    status: 'fiat_sent',
    fiatSentAt: stamp,
  });
  return {
    ...trade,
    status: 'fiat_sent',
    fiatSentAt: stamp,
    updatedAt: stamp,
  };
}
