/**
 * Derivación de la dirección del escrow. Ambos pares deben obtener exactamente
 * la misma dirección antes de fondear.
 */
import {
  DefaultVtxo,
  timelockToSequence,
  type Arkade,
} from '@arkade-os/sdk';
import { toHex, fromHex } from '../crypto/hash';
import {
  escrowContractArgs,
  type EscrowAgreement,
  type PayoutScript,
} from './agreement';
import { loadEscrowProgram, type EscrowProgram } from './provider';

/**
 * Script de pago de una parte: su vault por defecto con el operador y el exit
 * delay pineados. No es su dirección Nostr ni su clave sin tweak.
 */
export function payoutScriptFor(
  xOnlyPubkey: string,
  serverPubKey: Uint8Array,
  exitDelaySeconds: number
): PayoutScript {
  const vtxo = new DefaultVtxo.Script({
    pubKey: fromHex(xOnlyPubkey),
    serverPubKey,
    csvTimelock: { type: 'seconds', value: BigInt(exitDelaySeconds) },
  });
  return { program: toHex(vtxo.tweakedPublicKey), version: 1 };
}

export type EscrowPayouts = {
  seller: PayoutScript;
  buyer: PayoutScript;
  exit: bigint;
};

/** Scripts de salida y secuencia de salida unilateral del acuerdo. */
export function escrowPayouts(
  client: Arkade,
  agreement: EscrowAgreement
): EscrowPayouts {
  const exitDelay = agreement.operatorExitDelay;
  return {
    seller: payoutScriptFor(
      agreement.satsSellerArkadePubkey,
      client.serverKey,
      exitDelay
    ),
    buyer: payoutScriptFor(
      agreement.fiatBuyerArkadePubkey,
      client.serverKey,
      exitDelay
    ),
    exit: BigInt(
      timelockToSequence({ type: 'seconds', value: BigInt(exitDelay) })
    ),
  };
}

export type DerivedEscrow = {
  address: string;
  program: EscrowProgram;
  args: ReturnType<typeof escrowContractArgs>;
};

export type EscrowContract = ReturnType<Arkade['contract']>;

/**
 * Comprueba que la sesión Arkade habla con el mismo operador que el acuerdo.
 * Un servidor distinto produce otra dirección y otra clave de servidor.
 */
export function assertOperatorMatches(
  client: Arkade,
  agreement: EscrowAgreement
): void {
  if (toHex(client.serverKey) !== agreement.operatorServerKey) {
    throw new Error('La sesión Arkade no está conectada al operador del escrow.');
  }
  if (
    client.emulatorKey &&
    toHex(client.emulatorKey) !== agreement.emulatorKey
  ) {
    throw new Error('La sesión Arkade no usa el emulador del escrow.');
  }
}

/**
 * Reconstruye el contrato del acuerdo con el programa compilado. Es la base
 * para verificar el fondeo, liberar y cancelar.
 */
export function escrowContract(
  client: Arkade,
  agreement: EscrowAgreement
): EscrowContract {
  assertOperatorMatches(client, agreement);
  const payouts = escrowPayouts(client, agreement);
  const args = escrowContractArgs(agreement, payouts, payouts.exit);
  return client.contract(loadEscrowProgram(), args);
}

/**
 * Construye el contrato y devuelve su dirección. `client` debe estar conectado
 * al operador pineado en el acuerdo.
 */
export function deriveEscrow(
  client: Arkade,
  agreement: EscrowAgreement
): DerivedEscrow {
  const payouts = escrowPayouts(client, agreement);
  const args = escrowContractArgs(agreement, payouts, payouts.exit);

  const program = loadEscrowProgram();
  const contract = client.contract(program, args);
  return { address: contract.address, program, args };
}
