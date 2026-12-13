/**
 * Fondeo externo del escrow (US3, revisado).
 *
 * La billetera de la app solo firma: el vendedor de sats envía los sats desde
 * una billetera externa a la dirección del covenant. La app no gasta fondos
 * propios; solo comprueba el índice y avisa a la contraparte.
 *
 * Cualquiera de las dos partes puede comprobar el fondeo, así que un DM
 * perdido no bloquea al comprador: ambos ven el mismo VTXO offchain en el operador.
 */
import { assertOperatorMatches, escrowContract } from './derive';
import {
  verifyFunding,
  waitForFunding,
  type FundedOutput,
} from './verifyFunding';
import {
  getAgreement,
  getTrade,
  updateTrade,
  nowIso,
  type TradeRow,
} from '../storage/repositories';
import { assertTransition } from '../trade/state';
import type { TradeContext } from '../trade/context';
import {
  fundedBodySchema,
  tradeEnvelopeSchema,
  type TradeEnvelope,
} from '../validation/schemas';

/** Margen mínimo que debe quedar antes del timeout para confirmar el fondeo. */
export const MIN_FUNDING_MARGIN_SECONDS = 60;

export type FundingResult = {
  trade: TradeRow;
  fundingTxid: string;
  output: FundedOutput;
};

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

function buildFundedEnvelope(
  trade: TradeRow,
  from: string,
  fundingTxid: string,
  escrowAddress: string
): TradeEnvelope {
  return tradeEnvelopeSchema.parse({
    v: 1,
    type: 'trade',
    tradeId: trade.id,
    orderId: trade.orderId,
    from,
    body: fundedBodySchema.parse({
      type: 'funded',
      tradeId: trade.id,
      escrowAddress,
      sats: trade.sats,
      fundingTxid,
    }),
  });
}

async function sendFundedNotice(
  ctx: TradeContext,
  trade: TradeRow,
  fundingTxid: string,
  escrowAddress: string
): Promise<void> {
  await ctx.nostr.sendDirectMessage(
    trade.fiatBuyerPubkey,
    buildFundedEnvelope(trade, ctx.wallet.nostr.pubkey, fundingTxid, escrowAddress)
  );
}

/**
 * Comprueba el fondeo externo y actualiza el comercio. Idempotente: si ya
 * estaba fondeado, reenvía el aviso (solo el vendedor) sin tocar fondos.
 */
export async function checkFunding(
  ctx: TradeContext,
  tradeId: string
): Promise<FundingResult> {
  const trade = await getTrade(ctx.db, tradeId);
  if (!trade) throw new Error('Comercio desconocido.');
  const self = ctx.wallet.nostr.pubkey;
  if (self !== trade.satsSellerPubkey && self !== trade.fiatBuyerPubkey) {
    throw new Error('No participas en este comercio.');
  }
  const isSeller = self === trade.satsSellerPubkey;

  const stored = await getAgreement(ctx.db, trade.id);
  if (!stored) {
    throw new Error('El comercio no tiene un acuerdo de escrow derivado.');
  }
  assertOperatorMatches(ctx.client, stored.agreement);

  if (!trade.escrowAddress) {
    throw new Error('El comercio no tiene dirección de escrow.');
  }

  // Reconstruir el contrato asegura que la dirección consultada es la del
  // acuerdo y no un valor local corrupto.
  const contract = escrowContract(ctx.client, stored.agreement);
  if (contract.address !== stored.address) {
    throw new Error('La dirección derivada no coincide con la dirección guardada.');
  }

  if (trade.status === 'funded' || trade.status === 'fiat_sent' || trade.status === 'released') {
    const output = await verifyFunding(ctx.client, stored.agreement);
    const fundingTxid = trade.fundingTxid ?? output.txid;
    if (!trade.fundingTxid) {
      await updateTrade(ctx.db, trade.id, {
        fundingTxid,
        fundedAt: trade.fundedAt ?? nowIso(),
      });
    }
    if (isSeller) {
      await sendFundedNotice(ctx, trade, fundingTxid, stored.address);
    }
    return { trade, fundingTxid, output };
  }

  assertTransition(trade.status, 'funded');

  if (isSeller) {
    const remaining = stored.agreement.timeoutAt - nowSeconds();
    if (remaining < MIN_FUNDING_MARGIN_SECONDS) {
      throw new Error(
        `Quedan ${remaining} s y el timeout debe estar al menos ` +
          `${MIN_FUNDING_MARGIN_SECONDS} s en el futuro para confirmar el fondeo.`
      );
    }
  }

  // El índice puede tardar unos segundos en mostrar la transacción externa.
  const output = await waitForFunding(ctx.client, stored.agreement, {
    attempts: 3,
    delayMs: 1200,
  });

  const stamp = nowIso();
  await updateTrade(ctx.db, trade.id, {
    status: 'funded',
    fundingTxid: output.txid,
    fundedAt: stamp,
  });

  if (isSeller) {
    await sendFundedNotice(ctx, trade, output.txid, stored.address);
  }

  return {
    trade: {
      ...trade,
      status: 'funded',
      fundingTxid: output.txid,
      fundedAt: stamp,
      updatedAt: stamp,
    },
    fundingTxid: output.txid,
    output,
  };
}

/**
 * El comprador recibe el aviso de fondeo y lo verifica contra el índice antes
 * de dar el escrow por bueno. Un aviso falso no debe habilitar el pago fiat.
 */
export async function handleFundedEnvelope(
  ctx: TradeContext,
  envelope: TradeEnvelope,
  body: ReturnType<typeof fundedBodySchema.parse>
): Promise<TradeRow> {
  const trade = await getTrade(ctx.db, envelope.tradeId);
  if (!trade || trade.orderId !== envelope.orderId) {
    throw new Error('Comercio desconocido.');
  }
  if (envelope.from !== trade.satsSellerPubkey) {
    throw new Error('Solo el vendedor de sats puede anunciar el fondeo.');
  }
  if (body.sats !== trade.sats) {
    throw new Error('El importe fondeado no coincide con el comercio.');
  }
  if (trade.escrowAddress && body.escrowAddress !== trade.escrowAddress) {
    throw new Error('La dirección fondeada no coincide con el escrow.');
  }

  if (
    trade.status === 'funded' ||
    trade.status === 'fiat_sent' ||
    trade.status === 'released'
  ) {
    return trade;
  }
  assertTransition(trade.status, 'funded');

  const stored = await getAgreement(ctx.db, trade.id);
  if (!stored) throw new Error('El comercio no tiene un acuerdo de escrow.');

  const output = await verifyFunding(ctx.client, stored.agreement);
  if (output.txid !== body.fundingTxid) {
    throw new Error('La transacción de fondeo no coincide con el escrow.');
  }

  const stamp = nowIso();
  await updateTrade(ctx.db, trade.id, {
    status: 'funded',
    fundingTxid: body.fundingTxid,
    fundedAt: stamp,
  });
  return {
    ...trade,
    status: 'funded',
    fundingTxid: body.fundingTxid,
    fundedAt: stamp,
    updatedAt: stamp,
  };
}
