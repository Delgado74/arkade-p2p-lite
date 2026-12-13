/**
 * Derivación de la dirección del escrow. Ambos pares deben obtener exactamente
 * la misma dirección antes de fondear.
 */
import {
  timelockToSequence,
  type Arkade,
} from '@arkade-os/sdk';
import { toHex } from '../crypto/hash';
import {
  escrowContractArgs,
  type EscrowAgreement,
  type PayoutScript,
} from './agreement';
import { loadEscrowProgram, type EscrowProgram } from './provider';
import { payoutScriptFromAddress } from './address';

/**
 * Scripts de pago de una parte vienen de su dirección externa, nunca de la
 * clave que firma el escrow.
 */
export type EscrowPayouts = {
  seller: PayoutScript;
  buyer: PayoutScript;
  exit: bigint;
};

/**
 * Scripts de pago tomados de las direcciones externas del acuerdo. La clave
 * de firma no decide el destino: el contrato paga a la billetera indicada.
 */
export function escrowPayouts(agreement: EscrowAgreement): EscrowPayouts {
  return {
    seller: payoutScriptFromAddress(
      agreement.sellerPayoutAddress,
      agreement.operatorServerKey
    ),
    buyer: payoutScriptFromAddress(
      agreement.buyerPayoutAddress,
      agreement.operatorServerKey
    ),
    exit: BigInt(
      timelockToSequence({
        type: 'seconds',
        value: BigInt(agreement.operatorExitDelay),
      })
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
  const payouts = escrowPayouts(agreement);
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
  const payouts = escrowPayouts(agreement);
  const args = escrowContractArgs(agreement, payouts, payouts.exit);

  const program = loadEscrowProgram();
  const contract = client.contract(program, args);
  return { address: contract.address, program, args };
}
