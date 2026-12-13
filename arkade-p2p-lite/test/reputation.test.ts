import { generateSecretKey, getPublicKey } from 'nostr-tools';
import { createTestDatabase } from './sqlite';
import { RATING_KIND } from '../src/constants/network';
import {
  buildRatingEvent,
  hasRatedTrade,
  markTradeRated,
  parseRatingEvent,
  summarizeRatingEvents,
  type RatingInput,
} from '../src/lib/reputation';

const TRADE_A = 'a'.repeat(64);
const TRADE_B = 'b'.repeat(64);
const TXID = 'c'.repeat(64);

function keys() {
  const secret = generateSecretKey();
  return { secret, pubkey: getPublicKey(secret) };
}

const rater = keys();
const ratee = keys();
const other = keys();

function input(overrides: Partial<RatingInput> = {}): RatingInput {
  return {
    tradeId: TRADE_A,
    rateePubkey: ratee.pubkey,
    rating: 5,
    role: 'buyer',
    outcome: 'released',
    txid: TXID,
    ...overrides,
  };
}

describe('rating event', () => {
  it('builds a minimal numeric event with evidence tags', () => {
    const event = buildRatingEvent(input(), rater.secret, 1000);
    expect(event.kind).toBe(RATING_KIND);
    expect(event.content).toBe('{"rating":5}');
    expect(event.tags).toEqual(
      expect.arrayContaining([
        ['d', TRADE_A],
        ['p', ratee.pubkey],
        ['t', 'arkade-p2p-rating'],
        ['role', 'buyer'],
        ['outcome', 'released'],
        ['txid', TXID],
      ])
    );
    const parsed = parseRatingEvent(event, ratee.pubkey);
    expect(parsed).toMatchObject({
      author: rater.pubkey,
      ratee: ratee.pubkey,
      tradeId: TRADE_A,
      rating: 5,
      role: 'buyer',
      outcome: 'released',
    });
  });

  it('rejects out-of-range, non-integer, and malformed inputs', () => {
    expect(() => buildRatingEvent(input({ rating: 0 }), rater.secret)).toThrow();
    expect(() => buildRatingEvent(input({ rating: 6 }), rater.secret)).toThrow();
    expect(() => buildRatingEvent(input({ rating: 4.5 }), rater.secret)).toThrow();
    expect(() =>
      buildRatingEvent(input({ tradeId: 'not-hex' }), rater.secret)
    ).toThrow();
    expect(() =>
      buildRatingEvent(input({ txid: 'short' }), rater.secret)
    ).toThrow();
  });

  it('rejects a tampered signature', () => {
    const event = buildRatingEvent(input(), rater.secret, 1000);
    const tampered = { ...event, content: '{"rating":1}' };
    expect(parseRatingEvent(tampered, ratee.pubkey)).toBeNull();
  });

  it('rejects self-ratings and ratings for another pubkey', () => {
    const self = buildRatingEvent(
      input({ rateePubkey: rater.pubkey }),
      rater.secret,
      1000
    );
    expect(parseRatingEvent(self)).toBeNull();

    const event = buildRatingEvent(input(), rater.secret, 1000);
    expect(parseRatingEvent(event, other.pubkey)).toBeNull();
  });

  it('rejects ratings from another network', () => {
    const event = buildRatingEvent(input(), rater.secret, 1000);
    const wrongNet = {
      ...event,
      tags: event.tags.map(tag =>
        tag[0] === 'network' ? ['network', 'bitcoin'] : tag
      ),
    };
    expect(parseRatingEvent(wrongNet, ratee.pubkey)).toBeNull();
  });
});

describe('rating summary', () => {
  it('averages, deduplicates by author+trade, and counts distinct counterparties', () => {
    const events = [
      buildRatingEvent(input({ rating: 5 }), rater.secret, 1000),
      buildRatingEvent(
        input({ tradeId: TRADE_B, rating: 4 }),
        rater.secret,
        1100
      ),
      buildRatingEvent(
        input({ rating: 3 }),
        other.secret,
        1200
      ),
      // Reemplazo del mismo autor y comercio: cuenta solo el más reciente.
      buildRatingEvent(input({ rating: 1 }), rater.secret, 1300),
    ];
    const summary = summarizeRatingEvents(events, ratee.pubkey);
    expect(summary.count).toBe(3);
    expect(summary.average).toBeCloseTo((1 + 4 + 3) / 3);
    expect(summary.counterparties).toBe(2);
    expect(summary.latestAt).toBe(1300);
  });

  it('ignores forged and unrelated events', () => {
    const valid = buildRatingEvent(input(), rater.secret, 1000);
    const forged = { ...valid, content: '{"rating":5}', id: 'f'.repeat(64) };
    expect(
      summarizeRatingEvents([forged], ratee.pubkey)
    ).toMatchObject({ count: 0, counterparties: 0 });
  });
});

describe('local rated marker', () => {
  it('remembers a trade once and tolerates duplicates', async () => {
    const { db } = await createTestDatabase();
    expect(await hasRatedTrade(db, TRADE_A)).toBe(false);
    await markTradeRated(db, TRADE_A);
    await markTradeRated(db, TRADE_A);
    expect(await hasRatedTrade(db, TRADE_A)).toBe(true);
    expect(await hasRatedTrade(db, TRADE_B)).toBe(false);
  });
});
