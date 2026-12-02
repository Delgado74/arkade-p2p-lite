/**
 * Fondeo del escrow por el vendedor de sats (US3).
 *
 * Solo el vendedor de sats fondea. Antes de enviar se reconstruye el contrato
 * desde el acuerdo guardado, se comprueba el operador y se exige un timeout
 * con margen suficiente. Después se verifica la salida en el índice y se avisa
 * al comprador por DM.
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

/** Margen mínimo que debe quedar antes del timeout para fondear. */
export const MIN_FUNDING_MARGIN_SECONDS = 60;

export type FundingResult = {
  trade: TradeRow;
  fundingTxid: string;
  output: FundedOutput;
};

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

/** El escrow se fondeó y se está esperando su confirmación en el índice. */
export class FundingPendingError extends Error {
  readonly fundingTxid: string;

  constructor(fundingTxid: string, cause: string) {
    super(
      `La transacción ${fundingTxid} se envió, pero el índice todavía no muestra ` +
        `la salida del escrow. ${cause}`
    );
    this.name = 'FundingPendingError';
    this.fundingTxid = fundingTxid;
  }
}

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
 * Fondea el escrow. Es idempotente: si el comercio ya está fondeado, verifica
 * la salida existente y reenvía el aviso en lugar de mover sats otra vez.
 */
export async function fundEscrow(
  ctx: TradeContext,
  tradeId: string
): Promise<FundingResult> {
  const trade = await getTrade(ctx.db, tradeId);
  if (!trade) throw new Error('Comercio desconocido.');
  if (trade.satsSellerPubkey !== ctx.wallet.nostr.pubkey) {
    throw new Error('Solo el vendedor de sats puede fondear el escrow.');
  }

  const stored = await getAgreement(ctx.db, trade.id);
  if (!stored) {
    throw new Error('El comercio no tiene un acuerdo de escrow derivado.');
  }
  assertOperatorMatches(ctx.client, stored.agreement);

  if (!trade.escrowAddress) {
    throw new Error('El comercio no tiene dirección de escrow.');
  }

  if (
    trade.status === 'funded' ||
    trade.status === 'fiat_sent' ||
    trade.status === 'released'
  ) {
    const output = await verifyFunding(ctx.client, stored.agreement);
    const fundingTxid = trade.fundingTxid ?? output.txid;
    await sendFundedNotice(ctx, trade, fundingTxid, stored.address);
    return { trade, fundingTxid, output };
  }

  assertTransition(trade.status, 'funded');

  const remaining = stored.agreement.timeoutAt - nowSeconds();
  if (remaining < MIN_FUNDING_MARGIN_SECONDS) {
    throw new Error(
      `Quedan ${remaining} s y el timeout debe estar al menos ` +
        `${MIN_FUNDING_MARGIN_SECONDS} s en el futuro para fondear.`
    );
  }

  const wallet = ctx.arkadeWallet;
  if (!wallet) throw new Error('La billetera Arkade no está disponible.');

  // Reconstruir el contrato asegura que la dirección enviada es exactamente la
  // del acuerdo, no un valor guardado que podría haberse corrompido.
  const contract = escrowContract(ctx.client, stored.agreement);
  if (contract.address !== stored.address) {
    throw new Error('La dirección derivada no coincide con la dirección guardada.');
  }

  let fundingTxid: string;
  try {
    fundingTxid = await wallet.send({
      recipients: [{ address: contract.address, amount: stored.agreement.sats }],
      validUntil: stored.agreement.timeoutAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido.';
    throw new Error(`No se pudo enviar el fondeo: ${message}`);
  }

  let output: FundedOutput;
  try {
    output = await waitForFunding(ctx.client, stored.agreement);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido.';
    throw new FundingPendingError(fundingTxid, message);
  }

  const stamp = nowIso();
  await updateTrade(ctx.db, trade.id, {
    status: 'funded',
    fundingTxid,
    fundedAt: stamp,
  });
  await sendFundedNotice(ctx, trade, fundingTxid, stored.address);

  return {
    trade: {
      ...trade,
      status: 'funded',
      fundingTxid,
      fundedAt: stamp,
      updatedAt: stamp,
    },
    fundingTxid,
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
