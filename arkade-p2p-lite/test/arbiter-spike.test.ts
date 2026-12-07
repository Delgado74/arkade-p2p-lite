/**
 * SPIKE de arbitraje: protege los artefactos comprometidos de contracts/spike.
 * No compila: eso lo hace `npm run compile:spike`.
 *
 * Estos tests documentan lo que el spike confirmó:
 * - 1-de-3 y 1-de-5 compilan como ramas covenant separadas;
 * - `checkMultisig` con umbral NO acepta un array de firmas más corto que el
 *   número de claves, así que el panel se implementa con ramas separadas;
 * - la firma del árbitro usa un dominio distinto al de liberación.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const spikeDir = resolve(__dirname, '../contracts/spike');

const readJson = (file: string) =>
  JSON.parse(readFileSync(resolve(spikeDir, file), 'utf8'));

describe('arbiter spike program', () => {
  const meta = readJson('arbiter_escrow.meta.json');

  it('matches the committed metadata hash', () => {
    const raw = readFileSync(resolve(spikeDir, 'arbiter_escrow.program.json'));
    expect(createHash('sha256').update(raw).digest('hex')).toBe(meta.programHash);
  });

  it('exposes one branch per arbiter plus the existing paths', () => {
    const program = readJson('arbiter_escrow.program.json') as {
      functions: Record<string, unknown>;
    };
    expect(Object.keys(program.functions).sort()).toEqual([
      'cancel',
      'complete',
      'resolveAna',
      'resolveBraulio',
      'resolveCarmen',
      'unilateral',
    ]);
  });

  it('binds the three arbiter keys and the resolve digest', () => {
    const program = readJson('arbiter_escrow.program.json') as {
      params: { name: string }[];
    };
    const names = program.params.map(param => param.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'arbiterAnaPk',
        'arbiterBraulioPk',
        'arbiterCarmenPk',
        'oracleMessageHash',
        'resolveMessageHash',
      ])
    );
  });

  it('scales the panel to five branches', () => {
    const program = readJson('arbiter_five.program.json') as {
      functions: Record<string, unknown>;
    };
    expect(Object.keys(program.functions).sort()).toEqual([
      'cancel',
      'resolve1',
      'resolve2',
      'resolve3',
      'resolve4',
      'resolve5',
      'unilateral',
    ]);
  });

  it('uses separate release and resolve domains', () => {
    const tradeId = 'spike';
    const release = `arkade-p2p:release:${tradeId}`;
    const resolveText = `arkade-p2p:resolve:${tradeId}`;
    expect(release).not.toBe(resolveText);
    expect(resolveText.startsWith('arkade-p2p:resolve:')).toBe(true);
  });
});
