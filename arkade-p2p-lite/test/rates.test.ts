import { createTestDatabase } from './sqlite';
import {
  fiatToSats,
  getRate,
  parseYadioRates,
  readRateCache,
  satsToFiat,
  writeRateCache,
  type RatesFetch,
} from '../src/lib/rates';

const NOW = 1_800_000_000;

function fakeFetch(payload: unknown): RatesFetch {
  return async () => ({
    ok: true,
    status: 200,
    json: async () => payload,
  });
}

function failingFetch(message = 'sin red'): RatesFetch {
  return async () => {
    throw new Error(message);
  };
}

describe('Yadio rate parsing', () => {
  it('normalizes the BTC map and skips BTC itself', () => {
    expect(
      parseYadioRates({
        BTC: { USD: 50000, eur: '45000', CUP: 1200, BTC: 1, BAD: 'x' },
      })
    ).toEqual({ USD: 50000, EUR: 45000, CUP: 1200 });
  });

  it('rejects a response without usable rates', () => {
    expect(() => parseYadioRates({ BTC: { BTC: 1 } })).toThrow(/utilizables/);
    expect(() => parseYadioRates({})).toThrow(/BTC/);
    expect(() => parseYadioRates(null)).toThrow(/objeto/);
  });
});

describe('fiat and sats conversion', () => {
  it('converts using fiat per BTC', () => {
    expect(fiatToSats(100, 50000)).toBe(200_000);
    expect(satsToFiat(200_000, 50000)).toBe(100);
  });

  it('rounds to whole sats', () => {
    expect(fiatToSats(10.5, 50000)).toBe(21_000);
    expect(fiatToSats(1, 3)).toBe(33_333_333);
  });

  it('rejects non-positive inputs', () => {
    expect(() => fiatToSats(0, 50000)).toThrow();
    expect(() => fiatToSats(10, 0)).toThrow();
    expect(() => satsToFiat(-1, 50000)).toThrow();
  });
});

describe('rate cache', () => {
  it('uses a fresh cache without fetching', async () => {
    const { db } = await createTestDatabase();
    await writeRateCache(db, {
      fetchedAt: NOW - 60,
      rates: { USD: 50000 },
    });
    let called = false;
    const fetchImpl: RatesFetch = async () => {
      called = true;
      throw new Error('no debería llamarse');
    };
    const quote = await getRate(db, 'USD', { now: NOW, fetchImpl });
    expect(called).toBe(false);
    expect(quote).toMatchObject({ rate: 50000, source: 'cache' });
  });

  it('fetches and persists when the cache is empty', async () => {
    const { db } = await createTestDatabase();
    const quote = await getRate(db, 'EUR', {
      fetchImpl: fakeFetch({ BTC: { EUR: 45000 } }),
    });
    expect(quote).toMatchObject({ rate: 45000, source: 'network' });
    const cached = await readRateCache(db);
    expect(cached?.rates.EUR).toBe(45000);
  });

  it('refreshes an expired cache', async () => {
    const { db } = await createTestDatabase();
    await writeRateCache(db, {
      fetchedAt: NOW - 7200,
      rates: { USD: 40000 },
    });
    const quote = await getRate(db, 'USD', {
      now: NOW,
      fetchImpl: fakeFetch({ BTC: { USD: 50000 } }),
    });
    expect(quote).toMatchObject({ rate: 50000, source: 'network' });
  });

  it('force bypasses a fresh cache', async () => {
    const { db } = await createTestDatabase();
    await writeRateCache(db, {
      fetchedAt: NOW - 60,
      rates: { USD: 40000 },
    });
    const quote = await getRate(db, 'USD', {
      force: true,
      now: NOW,
      fetchImpl: fakeFetch({ BTC: { USD: 50000 } }),
    });
    expect(quote).toMatchObject({ rate: 50000, source: 'network' });
  });

  it('falls back to stale cache when the network fails', async () => {
    const { db } = await createTestDatabase();
    await writeRateCache(db, {
      fetchedAt: NOW - 7200,
      rates: { CUP: 1200 },
    });
    const quote = await getRate(db, 'CUP', {
      now: NOW,
      fetchImpl: failingFetch(),
    });
    expect(quote).toMatchObject({ rate: 1200, source: 'stale' });
  });

  it('throws when there is no cache and no network', async () => {
    const { db } = await createTestDatabase();
    await expect(
      getRate(db, 'USD', { now: NOW, fetchImpl: failingFetch() })
    ).rejects.toThrow(/sin red/);
  });

  it('ignores a corrupt cache entry', async () => {
    const { db } = await createTestDatabase();
    await db.runAsync(
      'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)',
      ['rates.cache.v1', '{not json', new Date().toISOString()]
    );
    expect(await readRateCache(db)).toBeNull();
  });
});
