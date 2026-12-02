/** Valores compartidos por las pruebas, derivados del programa comprometido. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const raw = readFileSync(
  resolve(__dirname, '../contracts/escrow.program.json'),
  'utf8'
);

export const PROGRAMS = {
  hash: createHash('sha256').update(raw).digest('hex'),
};
