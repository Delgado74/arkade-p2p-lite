// SPIKE de arbitraje: compila las variantes de contracts/spike/*.ark e informa
// cuáles acepta arkadec y qué forma tiene el programa resultante.
//
//   npm run compile:spike            solo informa (no escribe artefactos)
//   npm run compile:spike -- --write escribe .program.json y .meta.json
//
// Preguntas que responde, sin tocar la red:
//   1. ¿Compilan varias ramas covenant con claves distintas y outputs iguales?
//   2. ¿Compila un `resolve` con `checkMultisig(..., 1)` (umbral parcial)?
//   3. ¿Compila `pubkey[3]` + `signerIndex` + `checkSigFromStack`?
//   4. ¿Compila 2-de-3 con `signature[2]`?
//   5. ¿Cuánto crece un panel de 1-de-5?
//
// El compilador es WebAssembly y nunca se ejecuta en el dispositivo.

import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from '@arkade-os/sdk/compiler';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const spikeDir = resolve(root, 'contracts/spike');
const write = process.argv.includes('--write');

const BIGINT_TAG = '$bigint';
const PROGRAM_FORMAT = 'arkade-program-json-v1';

const replacer = (_key, value) =>
  typeof value === 'bigint' ? { [BIGINT_TAG]: value.toString() } : value;
const serialize = value => `${JSON.stringify(value, replacer, 2)}\n`;
const sha256Hex = text =>
  createHash('sha256').update(text, 'utf8').digest('hex');

const stableStringify = value => {
  if (value === null) return 'null';
  if (typeof value === 'bigint') {
    return `{"${BIGINT_TAG}":"${value.toString()}"}`;
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
};

// Variantes exploratorias que el spike espera que NO compilen, para demostrar
// que el umbral parcial de `checkMultisig` no admite un array de firmas corto.
// Si alguna compilara, el script falla para que revisemos el hallazgo.
const EXPECT_FAIL = new Set(['arbiter_quorum.ark', 'arbiter_two_of_three.ark']);

const files = readdirSync(spikeDir)
  .filter(name => name.endsWith('.ark'))
  .sort();

const results = [];

for (const file of files) {
  const source = readFileSync(resolve(spikeDir, file), 'utf8');
  const stem = file.replace(/\.ark$/, '');
  let outcome;
  try {
    const { program, artifact, diagnostics } = await compile(
      { entry: file, files: { [file]: source } },
      { debug: false }
    );
    const errors = diagnostics.filter(d => d.severity === 'error');
    const ok = errors.length === 0;
    const programJson = serialize(program);
    const programHash = sha256Hex(programJson);
    outcome = {
      file,
      ok,
      contractName: artifact.contractName,
      functions: Object.keys(program.functions ?? {}).sort(),
      params: (program.params ?? []).map(param => param.name),
      artifactFingerprint: artifact.fingerprint ?? null,
      sourceBytes: Buffer.byteLength(source, 'utf8'),
      programHash,
      runtimeProgramHash: sha256Hex(stableStringify(program)),
      diagnostics: diagnostics.map(d => ({
        severity: d.severity,
        line: d.start?.line ?? 0,
        message: d.message,
      })),
    };
    if (ok && write) {
      writeFileSync(resolve(spikeDir, `${stem}.program.json`), programJson, 'utf8');
      writeFileSync(
        resolve(spikeDir, `${stem}.meta.json`),
        `${JSON.stringify(
          {
            format: PROGRAM_FORMAT,
            contractName: artifact.contractName,
            artifactFingerprint: artifact.fingerprint ?? null,
            sourceSha256: sha256Hex(source),
            programHash,
            runtimeProgramHash: outcome.runtimeProgramHash,
          },
          null,
          2
        )}\n`,
        'utf8'
      );
    }
  } catch (caught) {
    outcome = {
      file,
      ok: false,
      error: caught instanceof Error ? caught.message : String(caught),
    };
  }
  results.push(outcome);
}

console.log(JSON.stringify({ spikeDir, write, results }, null, 2));

const unexpected = results.filter(result => {
  const expectedToFail = EXPECT_FAIL.has(result.file);
  return expectedToFail ? result.ok : !result.ok;
});

if (unexpected.length > 0) {
  console.error(
    `\nResultado inesperado en: ${unexpected.map(r => r.file).join(', ')}`
  );
  process.exitCode = 1;
} else {
  console.log(
    `\nTodas las variantes se comportaron como se esperaba (${results.length} archivos).`
  );
}
