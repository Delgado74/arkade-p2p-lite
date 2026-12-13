/**
 * Reputación P2P mínima basada en eventos Nostr firmados.
 *
 * Mitigaciones deliberadas:
 * - solo se valora tras un comercio terminal con txid de escrow;
 * - solo las dos partes del comercio pueden valorar (el ratee no se autorrata);
 * - una valoración por comercio y evaluador (evento addressable con `d`);
 * - solo un número 1–5, sin texto libre ni datos personales;
 * - el agregado muestra valoraciones y contrapartes distintas, no una estrella
 *   que parezca una garantía.
 *
 * La fuente de verdad son los relays; la base local solo recuerda qué comercios
 * ya valoró este dispositivo.
 */
import {
  finalizeEvent,
  getEventHash,
  verifyEvent,
  type Event,
} from 'nostr-tools';
import { getSetting, setSetting } from '../storage/repositories';
import type { SqlExecutor } from '../storage/migrations';
import { hex64Schema } from '../validation/schemas';
import { NETWORK, RATING_KIND, RATING_TAG } from '../../constants/network';

export type RatingRole = 'buyer' | 'seller';
export type RatingOutcome = 'released' | 'refunded' | 'cancelled';

export type RatingInput = {
  tradeId: string;
  rateePubkey: string;
  /** Entero de 1 a 5. */
  rating: number;
  role: RatingRole;
  outcome: RatingOutcome;
  /** Txid de fondeo, liberación o cancelación que da contexto al comercio. */
  txid: string;
};

export type RatingRecord = Omit<RatingInput, 'rateePubkey'> & {
  eventId: string;
  author: string;
  ratee: string;
  createdAt: number;
};

export type RatingSummary = {
  count: number;
  average: number;
  counterparties: number;
  latestAt: number;
};

const RATED_KEY = 'ratings.mine.v1';
const MAX_REMEMBERED = 200;
const ROLES: RatingRole[] = ['buyer', 'seller'];
const OUTCOMES: RatingOutcome[] = ['released', 'refunded', 'cancelled'];

function tagValues(event: Event, name: string): string[] {
  return event.tags.filter(tag => tag[0] === name).map(tag => tag[1] ?? '');
}

function singleTag(event: Event, name: string): string | null {
  const values = tagValues(event, name);
  return values.length === 1 ? values[0] : null;
}

function isRating(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 5
  );
}

/** Construye y firma el evento de valoración. */
export function buildRatingEvent(
  input: RatingInput,
  secretKey: Uint8Array,
  createdAt: number = Math.floor(Date.now() / 1000)
): Event {
  const tradeId = hex64Schema.parse(input.tradeId);
  const ratee = hex64Schema.parse(input.rateePubkey);
  const txid = hex64Schema.parse(input.txid);
  if (!isRating(input.rating)) {
    throw new Error('La valoración debe ser un entero de 1 a 5.');
  }
  if (!ROLES.includes(input.role)) {
    throw new Error('Rol de valoración inválido.');
  }
  if (!OUTCOMES.includes(input.outcome)) {
    throw new Error('Resultado de comercio inválido.');
  }
  return finalizeEvent(
    {
      kind: RATING_KIND,
      created_at: createdAt,
      content: JSON.stringify({ rating: input.rating }),
      tags: [
        ['d', tradeId],
        ['p', ratee],
        ['t', RATING_TAG],
        ['role', input.role],
        ['outcome', input.outcome],
        ['txid', txid],
        ['network', NETWORK.name],
      ],
    },
    secretKey
  );
}

/** Valida forma y firma. Devuelve null para cualquier evento no válido. */
export function parseRatingEvent(
  event: Event,
  expectedRatee?: string
): RatingRecord | null {
  try {
    if (event.kind !== RATING_KIND) return null;
    // `verifyEvent` comprueba la firma contra `id`, pero no que `id` sea el
    // hash del contenido. Recalcularlo evita aceptar un evento manipulado.
    if (getEventHash(event) !== event.id) return null;
    if (!verifyEvent(event)) return null;
    const tradeId = singleTag(event, 'd');
    const ratee = singleTag(event, 'p');
    const role = singleTag(event, 'role');
    const outcome = singleTag(event, 'outcome');
    const txid = singleTag(event, 'txid');
    const network = singleTag(event, 'network');
    if (!tradeId || !ratee || !role || !outcome || !txid) return null;
    if (network !== NETWORK.name) return null;
    if (!tagValues(event, 't').includes(RATING_TAG)) return null;
    if (expectedRatee && ratee !== expectedRatee) return null;
    if (event.pubkey === ratee) return null;
    if (!ROLES.includes(role as RatingRole)) return null;
    if (!OUTCOMES.includes(outcome as RatingOutcome)) return null;
    if (!/^[0-9a-f]{64}$/.test(tradeId)) return null;
    if (!/^[0-9a-f]{64}$/.test(ratee)) return null;
    if (!/^[0-9a-f]{64}$/.test(txid)) return null;
    if (event.created_at <= 0) return null;
    const content: unknown = JSON.parse(event.content);
    if (!content || typeof content !== 'object') return null;
    const rating = (content as { rating?: unknown }).rating;
    if (!isRating(rating)) return null;
    return {
      eventId: event.id,
      author: event.pubkey,
      ratee,
      tradeId,
      rating,
      role: role as RatingRole,
      outcome: outcome as RatingOutcome,
      txid,
      createdAt: event.created_at,
    };
  } catch {
    return null;
  }
}

/**
 * Deduplica por (evaluador, comercio) conservando el evento más reciente,
 * descarta eventos inválidos y resume. Una misma contraparte puede valorar
 * varios comercios; se muestran ambos números.
 */
export function summarizeRatingEvents(
  events: Event[],
  ratee: string
): RatingSummary {
  const latest = new Map<string, RatingRecord>();
  for (const event of events) {
    const record = parseRatingEvent(event, ratee);
    if (!record) continue;
    const key = `${record.author}:${record.tradeId}`;
    const previous = latest.get(key);
    if (!previous || record.createdAt > previous.createdAt) {
      latest.set(key, record);
    }
  }
  const records = [...latest.values()];
  if (records.length === 0) {
    return { count: 0, average: 0, counterparties: 0, latestAt: 0 };
  }
  const total = records.reduce((sum, record) => sum + record.rating, 0);
  return {
    count: records.length,
    average: total / records.length,
    counterparties: new Set(records.map(record => record.author)).size,
    latestAt: Math.max(...records.map(record => record.createdAt)),
  };
}

async function readRated(db: SqlExecutor): Promise<string[]> {
  const raw = await getSetting(db, RATED_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (value): value is string =>
        typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
    );
  } catch {
    return [];
  }
}

export async function hasRatedTrade(
  db: SqlExecutor,
  tradeId: string
): Promise<boolean> {
  return (await readRated(db)).includes(tradeId);
}

/** Recuerda localmente que este dispositivo ya valoró el comercio. */
export async function markTradeRated(
  db: SqlExecutor,
  tradeId: string
): Promise<void> {
  hex64Schema.parse(tradeId);
  const current = (await readRated(db)).filter(value => value !== tradeId);
  current.unshift(tradeId);
  await setSetting(db, RATED_KEY, JSON.stringify(current.slice(0, MAX_REMEMBERED)));
}
