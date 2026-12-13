/**
 * Liberación del escrow (US3).
 *
 * El vendedor de sats es la autoridad de liberación: firma el hash del mensaje
 * de liberación con su identidad Arkade y gasta la ruta `complete` del
 * contrato, pagando al comprador de fiat. La firma es la que decide el momento;
 * cualquiera puede enviar la transacción, pero sin la firma no es válida.
 */
import { ArkAddress } from '@arkade-os/sdk';
import { fromHex } from '../crypto/hash';
import {
  releaseMessageHash,
  type EscrowAgreement,
} from './agreement';
import { escrowContract } from './derive';
import { findExactOutput, readEscrowOutputs } from './verifyFunding';
import {
  getAgreement,
  getTrade,
  nowIso,
  updateTrade,
  type TradeRow,
} from '../storage/repositories';
import { assertTransition } from '../trade/state';
import { closeOrder } from '../trade/orders';
import type { TradeContext } from '../trade/context';
import {
  releasedBodySchema,
  tradeEnvelopeSchema,
  type TradeEnvelope,
} from '../validation/schemas';

/** Bytes que firma el vendedor: SHA-256 del texto de liberación. */
export function releaseDigest(agreement: EscrowAgreement): Uint8Array {
  if (agreement.releaseMessageHash !== releaseMessageHash(agreement.tradeId)) {
    throw new Error('El hash de liberación del acuerdo no es válido.');
  }
  return fromHex(agreement.releaseMessageHash);
}

export type ReleaseAttestation = {
  message: Uint8Array;
  signature: Uint8Array;
};

/** Firma el digest con la identidad Arkade del vendedor. */
export async function attestRelease(
  ctx: TradeContext,
  agreement: EscrowAgreement
): Promise<ReleaseAttestation> {
  const message = releaseDigest(agreement);
  const signature = await ctx.wallet.arkade.signMessage(message, 'schnorr');
  return { message, signature };
}

function buildReleasedEnvelope(
  trade: TradeRow,
  from: string,
  releaseTxid: string,
  escrowAddress: string
): TradeEnvelope {
  return tradeEnvelopeSchema.parse({
    v: 1,
    type: 'trade',
    tradeId: trade.id,
    orderId: trade.orderId,
    from,
    body: releasedBodySchema.parse({
      type: 'released',
      tradeId: trade.id,
      releaseTxid,
      escrowAddress,
    }),
  });
}

/**
 * Libera el escrow hacia el comprador. Idempotente: si ya se liberó, devuelve
 * el comercio sin volver a firmar ni gastar.
 */
export async function releaseEscrow(
  ctx: TradeContext,
  tradeId: string
): Promise<TradeRow> {
  const trade = await getTrade(ctx.db, tradeId);
  if (!trade) throw new Error('Comercio desconocido.');
  if (trade.satsSellerPubkey !== ctx.wallet.nostr.pubkey) {
    throw new Error('Solo el vendedor de sats puede liberar el escrow.');
  }
  if (trade.status === 'released') return trade;

  const stored = await getAgreement(ctx.db, trade.id);
  if (!stored) throw new Error('El comercio no tiene un acuerdo de escrow.');

  assertTransition(trade.status, 'released');

  const outputs = await readEscrowOutputs(ctx.client, stored.agreement);
  const output = findExactOutput(outputs, stored.agreement.sats);
  if (!output) {
    throw new Error(
      `El escrow no tiene una salida de ${stored.agreement.sats} sats para liberar.`
    );
  }

  const contract = escrowContract(ctx.client, stored.agreement);
  const attestation = await attestRelease(ctx, stored.agreement);
  const buyerScript = ArkAddress.decode(
    stored.agreement.buyerPayoutAddress
  ).pkScript;

  let releaseTxid: string;
  try {
    const result = await contract.functions
      .complete({
        arkadeScript: [attestation.message, attestation.signature],
      })
      .from(output)
      .to(buyerScript, BigInt(stored.agreement.sats))
      .send();
    releaseTxid = result.txid;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido.';
    throw new Error(`No se pudo liberar el escrow: ${message}`);
  }

  const stamp = nowIso();
  await updateTrade(ctx.db, trade.id, {
    status: 'released',
    releaseTxid,
    releasedAt: stamp,
  });
  await ctx.nostr.sendDirectMessage(
    trade.fiatBuyerPubkey,
    buildReleasedEnvelope(trade, ctx.wallet.nostr.pubkey, releaseTxid, stored.address)
  );
  await closeOrder(ctx, trade.orderId, 'success');

  return {
    ...trade,
    status: 'released',
    releaseTxid,
    releasedAt: stamp,
    updatedAt: stamp,
  };
}

/** El comprador recibe el aviso de liberación y cierra el comercio. */
export async function handleReleasedEnvelope(
  ctx: TradeContext,
  envelope: TradeEnvelope,
  body: ReturnType<typeof releasedBodySchema.parse>
): Promise<TradeRow> {
  const trade = await getTrade(ctx.db, envelope.tradeId);
  if (!trade || trade.orderId !== envelope.orderId) {
    throw new Error('Comercio desconocido.');
  }
  if (envelope.from !== trade.satsSellerPubkey) {
    throw new Error('Solo el vendedor de sats puede anunciar la liberación.');
  }
  if (body.escrowAddress && body.escrowAddress !== trade.escrowAddress) {
    throw new Error('La liberación no corresponde a este escrow.');
  }

  if (trade.status === 'released') return trade;
  assertTransition(trade.status, 'released');

  const stored = await getAgreement(ctx.db, trade.id);
  if (stored) {
    const outputs = await readEscrowOutputs(ctx.client, stored.agreement);
    if (findExactOutput(outputs, stored.agreement.sats)) {
      throw new Error(
        'El escrow todavía tiene los sats sin gastar; la liberación no está confirmada.'
      );
    }
  }

  const stamp = nowIso();
  await updateTrade(ctx.db, trade.id, {
    status: 'released',
    releaseTxid: body.releaseTxid,
    releasedAt: stamp,
  });
  await closeOrder(ctx, trade.orderId, 'success');
  return {
    ...trade,
    status: 'released',
    releaseTxid: body.releaseTxid,
    releasedAt: stamp,
    updatedAt: stamp,
  };
}
