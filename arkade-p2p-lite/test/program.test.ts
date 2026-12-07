/**
 * Verifica que el programa comprometido sea el que la app va a consumir.
 * No compila el contrato: eso es responsabilidad de `npm run compile:escrow`.
 * Estas pruebas protegen contra un JSON editado a mano, un `$bigint` perdido o
 * un cambio accidental en las funciones del covenant.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  PROGRAM_META,
  loadEscrowProgram,
  reviveBigints,
  stableStringify,
} from '../src/lib/escrow/provider';

const contracts = resolve(__dirname, '../contracts');

const readJson = (file: string) =>
  JSON.parse(readFileSync(resolve(contracts, file), 'utf8'));

const reviveProgram = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(reviveProgram);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.$bigint === 'string') return BigInt(record.$bigint);
    return Object.fromEntries(
      Object.entries(record).map(([key, item]) => [key, reviveProgram(item)])
    );
  }
  return value;
};

describe('compiled escrow program', () => {
  const meta = readJson('escrow.meta.json');

  it('matches the committed metadata hash', () => {
    const raw = readFileSync(resolve(contracts, 'escrow.program.json'));
    expect(createHash('sha256').update(raw).digest('hex')).toBe(meta.programHash);
  });

  it('exposes the release, cancel, exit, and three resolve paths', () => {
    const program = reviveProgram(readJson('escrow.program.json')) as {
      functions: Record<string, unknown>;
    };
    expect(Object.keys(program.functions).sort()).toEqual([
      'cancel',
      'complete',
      'resolve1',
      'resolve2',
      'resolve3',
      'unilateral',
    ]);
  });

  it('declares every constructor argument the agreement pins', () => {
    const program = reviveProgram(readJson('escrow.program.json')) as {
      params: { name: string }[];
    };
    const names = program.params.map(param => param.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'partyAPk',
        'partyBPk',
        'oraclePk',
        'arbiter1Pk',
        'arbiter2Pk',
        'arbiter3Pk',
        'oracleMessageHash',
        'resolveMessageHash',
        'partyAScript.program',
        'partyAScript.version',
        'partyBScript.program',
        'partyBScript.version',
        'amount',
        'timeoutAt',
        'exit',
      ])
    );
  });

  it('revives tagged bigints and matches the runtime hash', () => {
    const program = loadEscrowProgram() as {
      functions: Record<string, { arkadeScript?: { asm: unknown[] } }>;
    };
    expect(PROGRAM_META.runtimeProgramHash).toHaveLength(64);
    expect(
      createHash('sha256')
        .update(stableStringify(reviveBigints(readJson('escrow.program.json'))))
        .digest('hex')
    ).toBe(PROGRAM_META.runtimeProgramHash);
    expect(
      program.functions.complete.arkadeScript?.asm.some(
        item => typeof item === 'bigint'
      )
    ).toBe(true);
  });
});
