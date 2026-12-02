/**
 * Verificación del fondeo del escrow.
 *
 * El índice del operador devuelve las salidas que pagan al script del
 * contrato. Aquí se comprueba que exista una salida por el importe exacto del
 * acuerdo; una cantidad distinta se rechaza aunque el script sea correcto.
 */
import type { Arkade, VirtualCoin } from '@arkade-os/sdk';
import type { EscrowAgreement } from './agreement';
import { escrowContract } from './derive';

export type FundedOutput = {
  txid: string;
  vout: number;
  value: number;
};

const toFundedOutput = (coin: VirtualCoin): FundedOutput => ({
  txid: coin.txid,
  vout: coin.vout,
  value: coin.value,
});

/** Salidas gastables del contrato, tal como las ve el índice del operador. */
export async function readEscrowOutputs(
  client: Arkade,
  agreement: EscrowAgreement
): Promise<VirtualCoin[]> {
  const contract = escrowContract(client, agreement);
  return contract.getUtxos();
}

/** Busca la salida completa con el importe exacto; `null` si no existe. */
export function findExactOutput(
  outputs: readonly VirtualCoin[],
  sats: number
): VirtualCoin | null {
  return outputs.find(output => output.value === sats) ?? null;
}

/** Busca una única salida con el importe exacto; `null` si no existe. */
export function selectExactOutput(
  outputs: readonly VirtualCoin[],
  sats: number
): FundedOutput | null {
  const exact = findExactOutput(outputs, sats);
  return exact ? toFundedOutput(exact) : null;
}

export function describeOutputs(outputs: readonly VirtualCoin[]): string {
  if (outputs.length === 0) return 'sin salidas';
  return outputs.map(output => `${output.value} sats`).join(', ');
}

/**
 * Exige una salida por el importe exacto. Falla también si el escrow tiene
 * varias salidas y ninguna coincide: un importe parcial no se acepta.
 */
export async function verifyFunding(
  client: Arkade,
  agreement: EscrowAgreement
): Promise<FundedOutput> {
  const outputs = await readEscrowOutputs(client, agreement);
  const found = selectExactOutput(outputs, agreement.sats);
  if (!found) {
    throw new Error(
      `El escrow no tiene una salida de ${agreement.sats} sats (${describeOutputs(
        outputs
      )}).`
    );
  }
  return found;
}

const sleep = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms));

export type WaitOptions = {
  attempts?: number;
  delayMs?: number;
};

/**
 * Reintenta la verificación mientras el índice propaga la transacción. El
 * último error se propaga sin recortar ni ocultar el motivo.
 */
export async function waitForFunding(
  client: Arkade,
  agreement: EscrowAgreement,
  options: WaitOptions = {}
): Promise<FundedOutput> {
  const attempts = options.attempts ?? 10;
  const delayMs = options.delayMs ?? 1500;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await verifyFunding(client, agreement);
    } catch (error) {
      lastError = error;
      if (attempt < attempts - 1) await sleep(delayMs);
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('No se pudo verificar el fondeo del escrow.');
}
