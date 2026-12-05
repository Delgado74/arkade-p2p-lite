/**
 * Guardas de seguridad del escrow. Antes de mover sats, ambas partes comparan
 * la dirección, el hash de parámetros y el hash del programa compilado.
 */
import { MIN_TRADE_TIMEOUT_SECONDS } from '../../constants/network';
import type { EscrowAgreement } from '../escrow/agreement';

export type EscrowFingerprint = {
  address: string;
  parametersHash: string;
  programHash: string;
};

export class EscrowMismatchError extends Error {
  readonly differences: string[];

  constructor(differences: string[]) {
    super(`El escrow no coincide: ${differences.join(', ')}.`);
    this.name = 'EscrowMismatchError';
    this.differences = differences;
  }
}

/** Devuelve la lista de campos distintos; vacía significa que coinciden. */
export function compareFingerprints(
  local: EscrowFingerprint,
  remote: EscrowFingerprint
): string[] {
  const differences: string[] = [];
  if (local.address !== remote.address) differences.push('dirección');
  if (local.parametersHash !== remote.parametersHash) {
    differences.push('parámetros');
  }
  if (local.programHash !== remote.programHash) {
    differences.push('programa');
  }
  return differences;
}

export function assertSameFingerprint(
  local: EscrowFingerprint,
  remote: EscrowFingerprint
): void {
  const differences = compareFingerprints(local, remote);
  if (differences.length > 0) {
    throw new EscrowMismatchError(differences);
  }
}

/**
 * El timeout debe estar en el futuro y ser corto. Un valor absurdo sería una
 * trampa silenciosa: el vendedor podría cancelar de inmediato.
 */
export function assertTimeoutWindow(
  timeoutAt: number,
  nowSeconds: number,
  minSeconds = MIN_TRADE_TIMEOUT_SECONDS,
  maxSeconds = 7 * 24 * 60 * 60
): void {
  const delta = timeoutAt - nowSeconds;
  if (!Number.isInteger(timeoutAt) || delta < minSeconds) {
    throw new Error('El timeout debe estar al menos 3 minutos en el futuro.');
  }
  if (delta > maxSeconds) {
    throw new Error('El timeout no puede superar 7 días.');
  }
}

export function fingerprintFromAgreement(
  agreement: EscrowAgreement,
  address: string,
  parametersHash: string
): EscrowFingerprint {
  return { address, parametersHash, programHash: agreement.programHash };
}
