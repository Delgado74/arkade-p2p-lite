// Publica el panel de árbitros de demostración y la lista curada firmada.
//
//   ARBITER_LIST_NSEC=nsec1... node scripts/publish-arbiters.mjs --version 3
//   ... --dry-run          no publica, solo imprime los eventos
//   ... --relay wss://...  añade un relay
//
// La nsec del mantenedor se lee del entorno y nunca se imprime. Las claves de
// los tres árbitros de demo son reproducibles a propósito (ver
// src/constants/arbiters.ts): este panel sirve para el tutorial y para probar
// el flujo, no para proteger sats reales.

import { createHash } from 'node:crypto';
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

const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const versionIndex = argv.indexOf('--version');
const version = versionIndex >= 0 ? Number(argv[versionIndex + 1]) : 2;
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
      'Falta ARBITER_LIST_NSEC. Ejemplo: ARBITER_LIST_NSEC=nsec1... node scripts/publish-arbiters.mjs'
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

function attestation(secret, createdAt) {
  const pubkey = getPublicKey(secret);
  return finalizeEvent(
    {
      kind: ATTESTATION_KIND,
      created_at: createdAt,
      content: JSON.stringify({
        arkadePubkey: pubkey,
        network: NETWORK,
        since: createdAt,
        statement: 'Actúo como árbitro de arkade-p2p en mutinynet.',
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
const secrets = demoSecrets();
const attestations = secrets.map(secret => attestation(secret, createdAt));
const members = secrets.map((secret, index) => {
  const pubkey = getPublicKey(secret);
  return { pubkey, arkadePubkey: pubkey, name: NAMES[index] };
});
const list = arbiterList(
  members,
  readMaintainerSecret(),
  Math.max(createdAt, ...attestations.map(event => event.created_at))
);

console.log(`Panel v${version} con ${members.length} árbitros:`);
for (const member of members) {
  console.log(`  ${member.name}: ${nip19.npubEncode(member.pubkey)}`);
}
console.log(`Lista ${list.id.slice(0, 16)}…`);

if (dryRun) {
  console.log(JSON.stringify({ attestations, list }, null, 2));
} else {
  await publish([...attestations, list]);
}
