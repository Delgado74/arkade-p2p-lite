/**
 * Lista curada de árbitros (v0.4).
 *
 * Un evento Nostr firmado por el mantenedor publica los tres árbitros de la
 * comunidad. La app lo descarga, lo verifica, rechaza versiones menores que la
 * cacheada (rollback), guarda la última buena y, si no hay red, cae en la lista
 * embebida en el APK.
 *
 * La lista sirve para descubrir y curar, no para autorizar gastos: la orden y
 * el acuerdo llevan las tres claves, y el escrow solo obedece al contrato.
 *
 * Evento:
 *   kind 38386, addressable con d = "arkade-p2p:arbiters:mutinynet"
 *   tags: ["d", ARBITER_LIST_D], ["t", ARBITER_LIST_TAG]
 *   content: {"version","updatedAt","members":[{pubkey,arkadePubkey,name}]}
 */
import {
  finalizeEvent,
  getEventHash,
  verifyEvent,
  type Event,
} from 'nostr-tools';
import {
  ARBITER_LIST_D,
  ARBITER_LIST_KIND,
  ARBITER_LIST_TAG,
  EMBEDDED_ARBITER_LIST,
  MAINTAINER_PUBKEY,
} from '../../constants/arbiters';
import { NETWORK } from '../../constants/network';
import type { SqlExecutor } from '../storage/migrations';
import { hex64Schema, xOnlyPubkeySchema } from '../validation/schemas';
import { MAX_CLOCK_SKEW_SECONDS } from './attestation';

export const MAX_MEMBERS = 3;
export const MAX_NAME_LENGTH = 32;
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export type ArbiterMember = {
  /** npub en hex. */
  pubkey: string;
  arkadePubkey: string;
  name: string;
};

export type ArbiterList = {
  version: number;
  updatedAt: number;
  members: [ArbiterMember, ArbiterMember, ArbiterMember];
};

export type ArbiterListInput = {
  version: number;
  updatedAt?: number;
  members: readonly ArbiterMember[];
};

export type ArbiterListSource = 'network' | 'cache' | 'embedded';

const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

function parseMember(value: unknown): ArbiterMember | null {
  if (!value || typeof value !== 'object') return null;
  const { pubkey, arkadePubkey, name } = value as Record<string, unknown>;
  if (typeof pubkey !== 'string' || !hex64Schema.safeParse(pubkey).success) {
    return null;
  }
  if (
    typeof arkadePubkey !== 'string' ||
    !xOnlyPubkeySchema.safeParse(arkadePubkey).success
  ) {
    return null;
  }
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_NAME_LENGTH) return null;
  if (CONTROL_CHARS.test(trimmed)) return null;
  return { pubkey, arkadePubkey, name: trimmed };
}

/** Valida las reglas del panel: exactamente tres, sin duplicados. */
export function parseMembers(
  value: unknown
): [ArbiterMember, ArbiterMember, ArbiterMember] | null {
  if (!Array.isArray(value) || value.length !== MAX_MEMBERS) return null;
  const members = value.map(parseMember);
  if (members.some(member => member === null)) return null;
  const list = members as ArbiterMember[];
  if (new Set(list.map(m => m.pubkey)).size !== MAX_MEMBERS) return null;
  if (new Set(list.map(m => m.arkadePubkey)).size !== MAX_MEMBERS) return null;
  return [list[0], list[1], list[2]];
}

/** Construye y firma la lista. El llamador aporta la clave del mantenedor. */
export function buildArbiterListEvent(
  input: ArbiterListInput,
  secretKey: Uint8Array,
  createdAt: number = Math.floor(Date.now() / 1000)
): Event {
  if (!isPositiveInt(input.version)) {
    throw new Error('La versión de la lista debe ser un entero positivo.');
  }
  const updatedAt = input.updatedAt ?? createdAt;
  if (!isPositiveInt(updatedAt)) {
    throw new Error('`updatedAt` debe ser un entero positivo.');
  }
  if (updatedAt > createdAt + MAX_CLOCK_SKEW_SECONDS) {
    throw new Error('`updatedAt` no puede estar en el futuro.');
  }
  const members = parseMembers(input.members);
  if (!members) {
    throw new Error(
      'La lista debe tener exactamente tres árbitros únicos y válidos.'
    );
  }
  return finalizeEvent(
    {
      kind: ARBITER_LIST_KIND,
      created_at: createdAt,
      content: JSON.stringify({
        version: input.version,
        updatedAt,
        network: NETWORK.name,
        members,
      }),
      tags: [
        ['d', ARBITER_LIST_D],
        ['t', ARBITER_LIST_TAG],
        ['n', NETWORK.name],
      ],
    },
    secretKey
  );
}

function singleTag(event: Event, name: string): string | null {
  const values = event.tags
    .filter(tag => tag[0] === name)
    .map(tag => tag[1] ?? '');
  return values.length === 1 ? values[0] : null;
}

/**
 * Verifica forma, firma, mantenedor, red y versión. Devuelve null ante
 * cualquier evento inválido; nunca lanza.
 */
export function parseArbiterListEvent(
  event: Event,
  options: { maintainerPubkey?: string; now?: number } = {}
): ArbiterList | null {
  try {
    if (event.kind !== ARBITER_LIST_KIND) return null;
    if (getEventHash(event) !== event.id) return null;
    if (!verifyEvent(event)) return null;
    if (event.pubkey !== (options.maintainerPubkey ?? MAINTAINER_PUBKEY)) {
      return null;
    }
    if (singleTag(event, 'd') !== ARBITER_LIST_D) return null;
    const t = event.tags
      .filter(tag => tag[0] === 't')
      .map(tag => tag[1] ?? '');
    if (!t.includes(ARBITER_LIST_TAG)) return null;
    const networkTag = singleTag(event, 'n');
    if (networkTag !== NETWORK.name) return null;

    const content: unknown = JSON.parse(event.content);
    if (!content || typeof content !== 'object') return null;
    const { version, updatedAt, network, members } = content as Record<
      string,
      unknown
    >;
    if (!isPositiveInt(version)) return null;
    if (!isPositiveInt(updatedAt)) return null;
    const now = options.now ?? Math.floor(Date.now() / 1000);
    if (updatedAt > now + MAX_CLOCK_SKEW_SECONDS) return null;
    if (network !== NETWORK.name) return null;
    const parsedMembers = parseMembers(members);
    if (!parsedMembers) return null;
    return { version, updatedAt, members: parsedMembers };
  } catch {
    return null;
  }
}

/** De todos los eventos válidos, la versión más alta. */
export function pickLatestArbiterList(
  events: Event[],
  options: { maintainerPubkey?: string; now?: number } = {}
): ArbiterList | null {
  let latest: ArbiterList | null = null;
  for (const event of events) {
    const list = parseArbiterListEvent(event, options);
    if (!list) continue;
    if (!latest || list.version > latest.version) latest = list;
  }
  return latest;
}

/**
 * Elige la lista a usar: la descargada solo si supera a la cacheada.
 * Una lista con la misma versión o menor se ignora (posible rollback).
 */
export function chooseArbiterList(
  fetched: ArbiterList | null,
  cached: ArbiterList | null
): { list: ArbiterList; source: ArbiterListSource } | null {
  if (fetched && (!cached || fetched.version > cached.version)) {
    return { list: fetched, source: 'network' };
  }
  if (cached) return { list: cached, source: 'cache' };
  if (fetched) return { list: fetched, source: 'network' };
  return null;
}

type CacheRow = {
  npub: string;
  arkade_pubkey: string;
  name: string;
  list_version: number;
  updated_at: number;
  maintainer_pubkey: string;
  fetched_at: string;
};

/** Persiste la última lista buena; reemplaza las filas anteriores. */
export async function saveArbiterList(
  db: SqlExecutor,
  list: ArbiterList,
  maintainerPubkey: string = MAINTAINER_PUBKEY
): Promise<void> {
  const fetchedAt = new Date().toISOString();
  await db.runAsync('DELETE FROM arbiter_list_cache', []);
  for (const member of list.members) {
    await db.runAsync(
      'INSERT INTO arbiter_list_cache (npub, arkade_pubkey, name, ' +
        'list_version, updated_at, maintainer_pubkey, fetched_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        member.pubkey,
        member.arkadePubkey,
        member.name,
        list.version,
        list.updatedAt,
        maintainerPubkey,
        fetchedAt,
      ]
    );
  }
}

/** Lee la última lista buena, o null si nunca se guardó una. */
export async function loadCachedArbiterList(
  db: SqlExecutor
): Promise<ArbiterList | null> {
  const rows = await db.getAllAsync<CacheRow>(
    'SELECT npub, arkade_pubkey, name, list_version, updated_at, ' +
      'maintainer_pubkey FROM arbiter_list_cache ORDER BY npub',
    []
  );
  if (rows.length !== MAX_MEMBERS) return null;
  const members = parseMembers(
    rows.map(row => ({
      pubkey: row.npub,
      arkadePubkey: row.arkade_pubkey,
      name: row.name,
    }))
  );
  if (!members) return null;
  const version = rows[0].list_version;
  if (rows.some(row => row.list_version !== version)) return null;
  const updatedAt = rows[0].updated_at;
  if (rows.some(row => row.updated_at !== updatedAt)) return null;
  return { version, updatedAt, members };
}

/** La lista embebida, validada con las mismas reglas. */
export function embeddedArbiterList(): ArbiterList {
  const members = parseMembers(EMBEDDED_ARBITER_LIST.members);
  if (!members) {
    throw new Error('La lista embebida no es válida.');
  }
  return {
    version: EMBEDDED_ARBITER_LIST.version,
    updatedAt: EMBEDDED_ARBITER_LIST.updatedAt,
    members,
  };
}

/**
 * Orquesta la resolución: descarga (si se puede), verifica, compara con la
 * caché, guarda la ganadora y cae en la embebida. Nunca lanza por red.
 */
export async function resolveArbiterList(
  db: SqlExecutor,
  fetchEvents: () => Promise<Event[]>,
  options: { maintainerPubkey?: string; now?: number } = {}
): Promise<{ list: ArbiterList; source: ArbiterListSource }> {
  const cached = await loadCachedArbiterList(db);
  let fetched: ArbiterList | null = null;
  try {
    fetched = pickLatestArbiterList(await fetchEvents(), options);
  } catch {
    fetched = null;
  }
  const chosen = chooseArbiterList(fetched, cached);
  if (chosen) {
    if (chosen.source === 'network') {
      await saveArbiterList(
        db,
        chosen.list,
        options.maintainerPubkey ?? MAINTAINER_PUBKEY
      );
    }
    return chosen;
  }
  return { list: embeddedArbiterList(), source: 'embedded' };
}
