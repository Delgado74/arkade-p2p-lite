/**
 * Carga del programa compilado. El compilador nunca corre en el dispositivo:
 * el JSON se genera en CI y aquí solo se revive y se verifica.
 */
import type { Arkade } from '@arkade-os/sdk';
import rawProgram from '../../../contracts/escrow.program.json';
import rawMeta from '../../../contracts/escrow.meta.json';
import { sha256Hex } from '../crypto/hash';

/** Tipo del programa que acepta `client.contract()`. */
export type EscrowProgram = Parameters<Arkade['contract']>[0];

export type ProgramMeta = {
  format: string;
  contractName: string;
  artifactFingerprint: string | null;
  sourceSha256: string;
  programHash: string;
  runtimeProgramHash: string;
};

export const PROGRAM_META = rawMeta as ProgramMeta;

const BIGINT_TAG = '$bigint';

/** Convierte `{ "$bigint": "123" }` en `123n`, recursivamente. */
export function reviveBigints(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reviveBigints);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record[BIGINT_TAG] === 'string') {
      return BigInt(record[BIGINT_TAG] as string);
    }
    return Object.fromEntries(
      Object.entries(record).map(([key, item]) => [key, reviveBigints(item)])
    );
  }
  return value;
}

/** JSON estable con claves ordenadas y bigints etiquetados. */
export function stableStringify(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'bigint') {
    return `{"${BIGINT_TAG}":"${value.toString()}"}`;
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys
      .map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(',')}}`;
  }
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
}

let cached: EscrowProgram | null = null;

/**
 * Devuelve el programa listo para `client.contract()` y falla si el JSON
 * empaquetado no coincide con los metadatos compilados.
 */
export function loadEscrowProgram(): EscrowProgram {
  if (cached) return cached;
  const program = reviveBigints(rawProgram);
  const runtimeHash = sha256Hex(stableStringify(program));
  if (runtimeHash !== PROGRAM_META.runtimeProgramHash) {
    throw new Error(
      'El programa de escrow empaquetado no coincide con escrow.meta.json.'
    );
  }
  cached = program as EscrowProgram;
  return cached;
}

/** Identidad del archivo comprometido; se pinea en el acuerdo. */
export const escrowProgramHash = (): string => PROGRAM_META.programHash;
