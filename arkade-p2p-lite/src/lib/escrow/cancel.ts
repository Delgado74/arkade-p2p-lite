/**
 * Cancelación y reembolso del escrow (US4).
 *
 * La ruta `cancel` sólo existe después de `timeoutAt` y devuelve el input
 * completo al vendedor de sats (`partyA`). No lleva firma: cualquiera puede
 * enviarla, pero la dirección fija el destino. Tras el timeout, liberar y
 * cancelar compiten; gana el primer gasto que acepte el emulador.
 */
import { ArkAddress } from '@arkade-os/sdk';
import { escrowContract } from './derive';
import { assertCancelEligible, ensureTransition } from '../trade/transitions';
import { closeOrder } from '../trade/orders';
import { readEscrowOutputs, findExactOutput } from './verifyFunding';
import {
  getAgreement,
  getTrade,
  nowIso,
  updateTrade,
  type TradeRow,
} from '../storage/repositories';
import type { TradeContext } from '../trade/context';
import {
  refundedBodySchema,
  tradeEnvelopeSchema,
  type TradeEnvelope,
} from '../validation/schemas';

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

function buildRefundedEnvelope(
  trade: TradeRow,
  from: string,
  cancelTxid: string,
  escrowAddress: string
): TradeEnvelope {
  return tradeEnvelopeSchema.parse({
    v: 1,
    type: 'trade',
    tradeId: trade.id,
    orderId: trade.orderId,
    from,
    body: refundedBodySchema.parse({
      type: 'refunded',
      tradeId: trade.id,
      cancelTxid,
      escrowAddress,
    }),
  });
}

/**
 * Cancela el escrow y recupera los sats para el vendedor. Idempotente: un
 * comercio ya reembolsado devuelve el estado sin volver a gastar.
 */
export async function cancelEscrow(
  ctx: TradeContext,
  tradeId: string
): Promise<TradeRow> {
  const trade = await getTrade(ctx.db, tradeId);
  if (!trade) throw new Error('Comercio desconocido.');
  if (trade.satsSellerPubkey !== ctx.wallet.nostr.pubkey) {
    throw new Error('Solo el vendedor de sats puede cancelar el escrow.');
  }
  if (trade.status === 'refunded') return trade;

  const stored = await getAgreement(ctx.db, trade.id);
  if (!stored) throw new Error('El comercio no tiene un acuerdo de escrow.');

  if (!trade.fundingTxid && trade.status === 'escrow_derived') {
    throw new Error('El escrow no está fondeado; no hay sats que recuperar.');
  }

  ensureTransition(trade.status, 'refunded');
  assertCancelEligible(stored.agreement.timeoutAt, nowSeconds());

  const outputs = await readEscrowOutputs(ctx.client, stored.agreement);
  const output = findExactOutput(outputs, stored.agreement.sats);
  if (!output) {
    throw new Error(
      `El escrow no tiene una salida de ${stored.agreement.sats} sats para cancelar.`
    );
  }

  const contract = escrowContract(ctx.client, stored.agreement);
  const sellerScript = ArkAddress.decode(
    stored.agreement.sellerPayoutAddress
  ).pkScript;

  let cancelTxid: string;
  try {
    const result = await contract.functions
      .cancel()
      .from(output)
      .to(sellerScript, BigInt(output.value))
      .send();
    cancelTxid = result.txid;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido.';
    throw new Error(`No se pudo cancelar el escrow: ${message}`);
  }

  const stamp = nowIso();
  await updateTrade(ctx.db, trade.id, {
    status: 'refunded',
    cancelTxid,
    refundedAt: stamp,
  });
  await ctx.nostr.sendDirectMessage(
    trade.fiatBuyerPubkey,
    buildRefundedEnvelope(trade, ctx.wallet.nostr.pubkey, cancelTxid, stored.address)
  );
  await closeOrder(ctx, trade.orderId, 'canceled');

  return {
    ...trade,
    status: 'refunded',
    cancelTxid,
    refundedAt: stamp,
    updatedAt: stamp,
  };
}

/** El comprador recibe el aviso de reembolso y cierra el comercio. */
export async function handleRefundedEnvelope(
  ctx: TradeContext,
  envelope: TradeEnvelope,
  body: ReturnType<typeof refundedBodySchema.parse>
): Promise<TradeRow> {
  const trade = await getTrade(ctx.db, envelope.tradeId);
  if (!trade || trade.orderId !== envelope.orderId) {
    throw new Error('Comercio desconocido.');
  }
  if (envelope.from !== trade.satsSellerPubkey) {
    throw new Error('Solo el vendedor de sats puede anunciar el reembolso.');
  }
  if (body.escrowAddress && body.escrowAddress !== trade.escrowAddress) {
    throw new Error('El reembolso no corresponde a este escrow.');
  }

  if (ensureTransition(trade.status, 'refunded') === 'noop') return trade;

  const stored = await getAgreement(ctx.db, trade.id);
  if (stored) {
    const outputs = await readEscrowOutputs(ctx.client, stored.agreement);
    if (findExactOutput(outputs, stored.agreement.sats)) {
      throw new Error(
        'El escrow todavía tiene los sats sin gastar; el reembolso no está confirmado.'
      );
    }
  }

  const stamp = nowIso();
  await updateTrade(ctx.db, trade.id, {
    status: 'refunded',
    cancelTxid: body.cancelTxid,
    refundedAt: stamp,
  });
  await closeOrder(ctx, trade.orderId, 'canceled');
  return {
    ...trade,
    status: 'refunded',
    cancelTxid: body.cancelTxid,
    refundedAt: stamp,
    updatedAt: stamp,
  };
}
