/**
 * Tasas de referencia BTC/fiat para el prototipo client-only.
 *
 * Mostro obtiene las tasas de un evento Nostr firmado por su daemon y cae a
 * Yadio. Aquí no hay daemon ni pubkey de confianza, así que la única fuente es
 * Yadio, con caché local de 1 hora. La tasa es informativa: las órdenes de esta
 * versión son siempre a precio fijo y el escrow no cambia.
 */
import { getSetting, setSetting } from '../storage/repositories';
import type { SqlExecutor } from '../storage/migrations';

export const YADIO_RATES_URL = 'https://api.yadio.io/exrates/BTC';
/** Frescura máxima de la caché, igual que Mostro. */
export const RATE_MAX_AGE_SECONDS = 60 * 60;
export const RATE_FETCH_TIMEOUT_MS = 10_000;
export const SATS_PER_BTC = 100_000_000;

const RATE_CACHE_KEY = 'rates.cache.v1';

export type RateCache = {
  fetchedAt: number;
  rates: Record<string, number>;
};

export type RateSource = 'cache' | 'network' | 'stale';

export type RateQuote = {
  currency: string;
  /** Precio de 1 BTC en la moneda, p. ej. 50000 USD. */
  rate: number;
  /** Unix en segundos en que se obtuvo la tasa. */
  fetchedAt: number;
  source: RateSource;
};

/** Fetch mínimo inyectable para probar sin red. */
export type RatesFetch = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string> }
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

function isRateCache(value: unknown): value is RateCache {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { fetchedAt?: unknown; rates?: unknown };
  if (
    typeof candidate.fetchedAt !== 'number' ||
    !Number.isFinite(candidate.fetchedAt) ||
    candidate.fetchedAt <= 0
  ) {
    return false;
  }
  if (!candidate.rates || typeof candidate.rates !== 'object') return false;
  return Object.values(candidate.rates as Record<string, unknown>).every(
    rate => typeof rate === 'number' && Number.isFinite(rate) && rate > 0
  );
}

/** Valida y normaliza `{ BTC: { USD: 50000, ... } }`. */
export function parseYadioRates(payload: unknown): Record<string, number> {
  if (!payload || typeof payload !== 'object') {
    throw new Error('La respuesta de tasas no es un objeto.');
  }
  const btc = (payload as { BTC?: unknown }).BTC;
  if (!btc || typeof btc !== 'object' || Array.isArray(btc)) {
    throw new Error('La respuesta de tasas no incluye BTC.');
  }
  const rates: Record<string, number> = {};
  for (const [code, value] of Object.entries(btc)) {
    if (code === 'BTC') continue;
    const numeric =
      typeof value === 'number'
        ? value
        : typeof value === 'string'
          ? Number(value)
          : Number.NaN;
    if (Number.isFinite(numeric) && numeric > 0) {
      rates[code.toUpperCase()] = numeric;
    }
  }
  if (Object.keys(rates).length === 0) {
    throw new Error('La respuesta de tasas no trae valores utilizables.');
  }
  return rates;
}

export async function fetchYadioRates(
  fetchImpl?: RatesFetch,
  timeoutMs = RATE_FETCH_TIMEOUT_MS
): Promise<Record<string, number>> {
  if (!fetchImpl) {
    throw new Error('No hay cliente HTTP disponible.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(YADIO_RATES_URL, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`Yadio respondió ${response.status}.`);
    }
    return parseYadioRates(await response.json());
  } finally {
    clearTimeout(timer);
  }
}

export async function readRateCache(
  db: SqlExecutor
): Promise<RateCache | null> {
  const raw = await getSetting(db, RATE_CACHE_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRateCache(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function writeRateCache(
  db: SqlExecutor,
  cache: RateCache
): Promise<void> {
  await setSetting(db, RATE_CACHE_KEY, JSON.stringify(cache));
}

/**
 * Devuelve la tasa de una moneda. Si la caché tiene menos de 1 hora se usa
 * directamente; si falla la red se devuelve la caché vieja marcada `stale`
 * para no bloquear el formulario.
 */
export async function getRate(
  db: SqlExecutor,
  currency: string,
  options: {
    force?: boolean;
    now?: number;
    fetchImpl?: RatesFetch;
    timeoutMs?: number;
  } = {}
): Promise<RateQuote> {
  const code = currency.toUpperCase();
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const cached = await readRateCache(db);
  const cachedRate = cached?.rates[code];

  if (
    !options.force &&
    cached &&
    cachedRate &&
    now - cached.fetchedAt < RATE_MAX_AGE_SECONDS
  ) {
    return {
      currency: code,
      rate: cachedRate,
      fetchedAt: cached.fetchedAt,
      source: 'cache',
    };
  }

  try {
    const rates = await fetchYadioRates(options.fetchImpl, options.timeoutMs);
    const rate = rates[code];
    if (!rate) {
      throw new Error(`No hay tasa disponible para ${code}.`);
    }
    const fetchedAt = Math.floor(Date.now() / 1000);
    await writeRateCache(db, { fetchedAt, rates });
    return { currency: code, rate, fetchedAt, source: 'network' };
  } catch (caught) {
    if (cachedRate) {
      return {
        currency: code,
        rate: cachedRate,
        fetchedAt: cached?.fetchedAt ?? 0,
        source: 'stale',
      };
    }
    throw caught instanceof Error
      ? caught
      : new Error('No se pudo obtener la tasa de referencia.');
  }
}

/** Convierte fiat a sats con la tasa `fiat por 1 BTC`. */
export function fiatToSats(fiat: number, rate: number): number {
  if (!Number.isFinite(fiat) || fiat <= 0) {
    throw new Error('El monto fiat debe ser mayor que cero.');
  }
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error('La tasa de referencia no es válida.');
  }
  return Math.round((fiat / rate) * SATS_PER_BTC);
}

/** Convierte sats a fiat con la tasa `fiat por 1 BTC`. */
export function satsToFiat(sats: number, rate: number): number {
  if (!Number.isFinite(sats) || sats <= 0) {
    throw new Error('El monto en sats debe ser mayor que cero.');
  }
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error('La tasa de referencia no es válida.');
  }
  return (sats / SATS_PER_BTC) * rate;
}
