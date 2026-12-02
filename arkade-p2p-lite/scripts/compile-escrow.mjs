// Compila contracts/escrow.ark en Node 22 y escribe un programa estable.
// El compilador es WebAssembly: nunca se ejecuta en el dispositivo.
//
//   npm run compile:escrow            escribe contracts/escrow.program.json
//   npm run compile:escrow -- --check compara con los archivos comprometidos
//
// El SDK no exporta programFromArtifact en runtime, así que el artefacto que
// viaja al APK es el Program ya compilado. Los bigint se etiquetan con
// { "$bigint": "..." } y la app los revive antes de client.contract().

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from '@arkade-os/sdk/compiler';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const sourcePath = resolve(root, 'contracts/escrow.ark');
const programPath = resolve(root, 'contracts/escrow.program.json');
const metaPath = resolve(root, 'contracts/escrow.meta.json');
const check = process.argv.includes('--check');

const BIGINT_TAG = '$bigint';
const PROGRAM_FORMAT = 'arkade-program-json-v1';

const replacer = (_key, value) =>
  typeof value === 'bigint' ? { [BIGINT_TAG]: value.toString() } : value;

const serialize = value => `${JSON.stringify(value, replacer, 2)}\n`;
const sha256Hex = text =>
  createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * JSON con claves ordenadas y bigints como `{"$bigint":"..."}`. La app calcula
 * el mismo hash sobre el programa importado para detectar un archivo cambiado.
 */
const stableStringify = value => {
  if (value === null) return 'null';
  if (typeof value === 'bigint') {
    return `{"${BIGINT_TAG}":"${value.toString()}"}`;
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(',')}}`;
  }
  if (typeof value === 'string') return JSON.stringify(value);
  return String(value);
};

const source = readFileSync(sourcePath, 'utf8');
const { program, artifact, diagnostics } = await compile(
  { entry: 'escrow.ark', files: { 'escrow.ark': source } },
  { debug: false }
);

for (const diagnostic of diagnostics) {
  console.error(
    `[${diagnostic.severity}] ${diagnostic.file ?? ''}:${diagnostic.start?.line ?? 0} ${diagnostic.message}`
  );
}
if (diagnostics.some(d => d.severity === 'error')) {
  process.exit(1);
}

const programJson = serialize(program);
const programHash = sha256Hex(programJson);
const meta = {
  format: PROGRAM_FORMAT,
  contractName: artifact.contractName,
  artifactFingerprint: artifact.fingerprint ?? null,
  sourceSha256: sha256Hex(source),
  programHash,
  runtimeProgramHash: sha256Hex(stableStringify(program)),
};
const metaJson = `${JSON.stringify(meta, null, 2)}\n`;

if (check) {
  const failures = [];
  if (!existsSync(programPath)) failures.push('falta contracts/escrow.program.json');
  if (!existsSync(metaPath)) failures.push('falta contracts/escrow.meta.json');
  if (failures.length === 0) {
    if (readFileSync(programPath, 'utf8') !== programJson) {
      failures.push('escrow.program.json no coincide con el contrato compilado');
    }
    if (readFileSync(metaPath, 'utf8') !== metaJson) {
      failures.push('escrow.meta.json no coincide con el contrato compilado');
    }
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error(`- ${failure}`);
    console.error(`programHash esperado: ${programHash}`);
    process.exit(1);
  }
  console.log(`Programa verificado: ${programHash}`);
} else {
  writeFileSync(programPath, programJson, 'utf8');
  writeFileSync(metaPath, metaJson, 'utf8');
  console.log(`Programa escrito: ${programPath}`);
  console.log(`Metadatos escritos: ${metaPath}`);
}

console.log(`contractName: ${artifact.contractName}`);
console.log(`artifactFingerprint: ${artifact.fingerprint ?? '(sin fingerprint)'}`);
console.log(`programHash: ${programHash}`);
console.log(`functions: ${Object.keys(program.functions).join(', ')}`);
