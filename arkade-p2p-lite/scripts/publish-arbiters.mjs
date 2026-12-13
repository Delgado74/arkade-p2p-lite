// Publica la lista curada de árbitros (kind 38386) firmada por el mantenedor.
//
// Con árbitros reales desde un archivo JSON:
//   ARBITER_LIST_NSEC=nsec1... node scripts/publish-arbiters.mjs --file scripts/arbiters.example.json --version 2
//
// Con el panel de demostración (solo mutinynet / tutorial):
//   ARBITER_LIST_NSEC=nsec1... node scripts/publish-arbiters.mjs --version 2
//
// Opciones:
//   --file <ruta.json>   lee 3 árbitros reales [{ name, npub | pubkey, arkadePubkey }]
//   --version <entero>   versión estrictamente mayor que la anterior (por defecto 2)
//   --relay wss://...    añade un relay adicional (repetible)
//   --dry-run            no publica, solo imprime los eventos que firmaría
//
// La nsec del mantenedor se lee del entorno y nunca se imprime.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { schnorr } from '@noble/curves/secp256k1.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { SimplePool, finalizeEvent, getPublicKey, nip19 } from 'nostr-tools';

const DEFAULT_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
];

const LIST_D = 'arkade-p2p:arbiters:mutinynet';
const LIST_KIND = 38386;
const LIST_TAG = 'arkade-p2p-arbiters';
const ATTESTATION_KIND = 38385;
const ATTESTATION_TAG = 'arkade-p2p-arbiter';
const NETWORK = 'mutinynet';
const NAMES = ['Braulio', 'Ana', 'Carmen'];
/** Orden de las claves en src/constants/arbiters.ts (ascendente). */
const DEMO_INDEX = [2, 1, 3];
const HEX64 = /^[0-9a-f]{64}$/;

const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const versionIndex = argv.indexOf('--version');
const version = versionIndex >= 0 ? Number(argv[versionIndex + 1]) : 2;
const fileIndex = argv.indexOf('--file');
const membersFile = fileIndex >= 0 ? argv[fileIndex + 1] : null;
const extraRelays = argv
  .map((value, index) => (value === '--relay' ? argv[index + 1] : null))
  .filter(Boolean);
const relays = [...new Set([...DEFAULT_RELAYS, ...extraRelays])];

if (!Number.isInteger(version) || version <= 0) {
  console.error('La versión debe ser un entero positivo.');
  process.exit(1);
}

function readMaintainerSecret() {
  if (dryRun) return createHash('sha256').update('dry-run-maintainer').digest();
  const raw = process.env.ARBITER_LIST_NSEC?.trim();
  if (!raw) {
    console.error(
      'Falta ARBITER_LIST_NSEC. Ejemplo: ARBITER_LIST_NSEC=nsec1... node scripts/publish-arbiters.mjs --file arbitros.json --version 2'
    );
    process.exit(1);
  }
  try {
    const decoded = nip19.decode(raw);
    if (decoded.type !== 'nsec') throw new Error('no es una nsec');
    return new Uint8Array(decoded.data);
  } catch {
    console.error('ARBITER_LIST_NSEC no es una nsec válida.');
    process.exit(1);
  }
}

function parseNostrPubkey(raw, label) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(`Falta npub/pubkey para ${label}.`);
  }
  const value = raw.trim();
  if (HEX64.test(value)) return value;
  if (value.startsWith('npub1')) {
    const decoded = nip19.decode(value);
    if (decoded.type === 'npub' && typeof decoded.data === 'string') {
      return decoded.data;
    }
  }
  throw new Error(`npub/pubkey inválido para ${label}: ${value}`);
}

function loadMembersFromFile(path) {
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw?.members;
  if (!Array.isArray(list) || list.length !== 3) {
    throw new Error('El archivo debe contener exactamente 3 árbitros.');
  }
  const members = list.map((item, idx) => {
    const label = `árbitro #${idx + 1}`;
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    if (!name || name.length > 32) {
      throw new Error(`Nombre inválido para ${label} (1–32 caracteres).`);
    }
    const pubkey = parseNostrPubkey(item.npub ?? item.pubkey, name);
    const arkadePubkey =
      typeof item.arkadePubkey === 'string' ? item.arkadePubkey.trim().toLowerCase() : '';
    if (!HEX64.test(arkadePubkey)) {
      throw new Error(`arkadePubkey inválida (64 hex) para ${name}.`);
    }
    return { pubkey, arkadePubkey, name };
  });

  if (new Set(members.map(m => m.pubkey)).size !== 3) {
    throw new Error('Los 3 árbitros deben tener npubs distintas.');
  }
  if (new Set(members.map(m => m.arkadePubkey)).size !== 3) {
    throw new Error('Los 3 árbitros deben tener arkadePubkeys distintas.');
  }
  return members.sort((a, b) => (a.arkadePubkey < b.arkadePubkey ? -1 : 1));
}

/** Las tres claves de demo: sha256("arkade-p2p:demo-arbiter:v1:<n>"). */
function demoSecrets() {
  return DEMO_INDEX.map(index =>
    new Uint8Array(
      createHash('sha256')
        .update(`arkade-p2p:demo-arbiter:v1:${index}`)
        .digest()
    )
  );
}

function demoAttestation(secret, createdAt) {
  const pubkey = getPublicKey(secret);
  const digest = createHash('sha256')
    .update(`arkade-p2p:arbiter-bind:${pubkey}:${NETWORK}`)
    .digest();
  const arkadeSignature = bytesToHex(schnorr.sign(digest, secret));
  return finalizeEvent(
    {
      kind: ATTESTATION_KIND,
      created_at: createdAt,
      content: JSON.stringify({
        arkadePubkey: pubkey,
        network: NETWORK,
        since: createdAt,
        statement: 'Actúo como árbitro de arkade-p2p en mutinynet.',
        arkadeSignature,
      }),
      tags: [
        ['d', pubkey],
        ['t', ATTESTATION_TAG],
        ['n', NETWORK],
      ],
    },
    secret
  );
}

function arbiterList(members, secret, createdAt) {
  return finalizeEvent(
    {
      kind: LIST_KIND,
      created_at: createdAt,
      content: JSON.stringify({
        version,
        updatedAt: createdAt,
        network: NETWORK,
        members,
      }),
      tags: [
        ['d', LIST_D],
        ['t', LIST_TAG],
        ['n', NETWORK],
      ],
    },
    secret
  );
}

async function publish(events) {
  const pool = new SimplePool();
  try {
    for (const event of events) {
      const results = await Promise.allSettled(pool.publish(relays, event));
      const delivered = results.filter(r => r.status === 'fulfilled').length;
      console.log(
        `${event.kind} ${event.id.slice(0, 16)}… publicado en ${delivered}/${relays.length} relays`
      );
    }
  } finally {
    pool.close(relays);
  }
}

const createdAt = Math.floor(Date.now() / 1000);
let attestations = [];
let members;

if (membersFile) {
  members = loadMembersFromFile(membersFile);
} else {
  const secrets = demoSecrets();
  attestations = secrets.map(secret => demoAttestation(secret, createdAt));
  members = secrets.map((secret, index) => {
    const pubkey = getPublicKey(secret);
    return { pubkey, arkadePubkey: pubkey, name: NAMES[index] };
  });
}

const list = arbiterList(
  members,
  readMaintainerSecret(),
  Math.max(createdAt, ...attestations.map(event => event.created_at))
);

console.log(`Panel v${version} (${membersFile ? membersFile : 'demo'}) con ${members.length} árbitros:`);
for (const member of members) {
  console.log(
    `  ${member.name}: ${nip19.npubEncode(member.pubkey)} (arkade: ${member.arkadePubkey.slice(0, 12)}…)`
  );
}
console.log(`Lista ${list.id.slice(0, 16)}…`);

if (dryRun) {
  console.log(JSON.stringify({ attestations, list }, null, 2));
} else {
  await publish([...attestations, list]);
}
