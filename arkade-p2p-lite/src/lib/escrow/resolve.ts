/**
 * Resolución por árbitro (v2, panel 1-de-3).
 *
 * Cualquiera de los tres árbitros fijados en el acuerdo puede firmar
 * `resolveMessageHash` con su clave Arkade y ejecutar su rama (`resolve1`,
 * `resolve2` o `resolve3`) para liberar los sats al comprador de fiat.
 * No existe rama de reembolso por árbitro: el vendedor siempre conserva
 * `cancel` tras `timeoutAt`.
 */
import { ArkAddress } from '@arkade-os/sdk';
import { fromHex } from '../crypto/hash';
import {
  resolveMessageHash,
  type EscrowAgreement,
} from './agreement';
import { escrowContract } from './derive';
import { findExactOutput, readEscrowOutputs } from './verifyFunding';
import type { TradeContext } from '../trade/context';

export type ArbiterBranch = 'resolve1' | 'resolve2' | 'resolve3';

const BRANCHES: readonly ArbiterBranch[] = ['resolve1', 'resolve2', 'resolve3'];

/** Devuelve la rama del contrato correspondiente a `arkadePubkey`, o null. */
export function arbiterBranchFor(
  agreement: EscrowAgreement,
  arkadePubkey: string
): ArbiterBranch | null {
  const index = agreement.arbiterArkadePubkeys.indexOf(arkadePubkey);
  return index >= 0 ? BRANCHES[index] : null;
}

/** Bytes que firma el árbitro: SHA-256 del texto de resolución atado al escrow. */
export function resolveDigest(agreement: EscrowAgreement): Uint8Array {
  const expected = resolveMessageHash(
    agreement.tradeId,
    agreement.satsSellerArkadePubkey,
    agreement.fiatBuyerArkadePubkey,
    agreement.sats
  );
  if (agreement.resolveMessageHash !== expected) {
    throw new Error('El hash de resolución del acuerdo no es válido.');
  }
  return fromHex(agreement.resolveMessageHash);
}

export type ResolutionAttestation = {
  branch: ArbiterBranch;
  message: Uint8Array;
  signature: Uint8Array;
};

/** Firma el digest de resolución con la identidad Arkade del árbitro. */
export async function attestResolution(
  ctx: TradeContext,
  agreement: EscrowAgreement
): Promise<ResolutionAttestation> {
  const branch = arbiterBranchFor(agreement, ctx.wallet.arkadePubkey);
  if (!branch) {
    throw new Error('Tu clave Arkade no pertenece al panel de árbitros de este escrow.');
  }
  const message = resolveDigest(agreement);
  const signature = await ctx.wallet.arkade.signMessage(message, 'schnorr');
  return { branch, message, signature };
}

export type ResolveResult = {
  txid: string;
  branch: ArbiterBranch;
};

/**
 * Ejecuta la rama `resolve1..3` correspondiente al árbitro actual y libera los
 * sats hacia `agreement.buyerPayoutAddress`.
 */
export async function resolveEscrow(
  ctx: TradeContext,
  agreement: EscrowAgreement
): Promise<ResolveResult> {
  const attestation = await attestResolution(ctx, agreement);
  const outputs = await readEscrowOutputs(ctx.client, agreement);
  const output = findExactOutput(outputs, agreement.sats);
  if (!output) {
    throw new Error(
      `El escrow no tiene una salida de ${agreement.sats} sats para resolver.`
    );
  }

  const contract = escrowContract(ctx.client, agreement);
  const buyerScript = ArkAddress.decode(agreement.buyerPayoutAddress).pkScript;
  const fn = contract.functions[attestation.branch];
  if (typeof fn !== 'function') {
    throw new Error(`El contrato cargado no expone la rama ${attestation.branch}.`);
  }

  try {
    const result = await fn({
      arkadeScript: [attestation.message, attestation.signature],
    })
      .from(output)
      .to(buyerScript, BigInt(agreement.sats))
      .send();
    return { txid: result.txid, branch: attestation.branch };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error desconocido.';
    throw new Error(`No se pudo resolver el escrow como árbitro: ${message}`);
  }
}
