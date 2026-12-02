import {
  assertTransition,
  canTransition,
  isTerminal,
  refundIsRisky,
  TRADE_STATUSES,
} from '../src/lib/trade/state';
import { shortId, tradeIdFor } from '../src/lib/trade/ids';

describe('trade state machine', () => {
  it('allows the happy path', () => {
    const path = [
      'created',
      'taken',
      'escrow_derived',
      'funded',
      'fiat_sent',
      'released',
    ] as const;
    for (let index = 1; index < path.length; index += 1) {
      expect(canTransition(path[index - 1], path[index])).toBe(true);
    }
  });

  it('blocks terminal transitions', () => {
    for (const terminal of ['released', 'refunded', 'cancelled'] as const) {
      expect(isTerminal(terminal)).toBe(true);
      for (const next of TRADE_STATUSES) {
        expect(canTransition(terminal, next)).toBe(false);
      }
    }
  });

  it('does not allow releasing an unfunded trade', () => {
    expect(() => assertTransition('escrow_derived', 'released')).toThrow();
  });

  it('flags refund after fiat sent as risky', () => {
    expect(refundIsRisky('fiat_sent')).toBe(true);
    expect(refundIsRisky('funded')).toBe(false);
  });
});

describe('trade ids', () => {
  it('are deterministic and order plus taker dependent', () => {
    const taker = 'a'.repeat(64);
    const first = tradeIdFor('order-1', taker);
    expect(first).toBe(tradeIdFor('order-1', taker));
    expect(first).not.toBe(tradeIdFor('order-2', taker));
    expect(first).not.toBe(tradeIdFor('order-1', 'b'.repeat(64)));
    expect(first).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects malformed input', () => {
    expect(() => tradeIdFor('', 'a'.repeat(64))).toThrow();
    expect(() => tradeIdFor('order', 'not-a-key')).toThrow();
  });

  it('shortens for display only', () => {
    expect(shortId('1234567890abcdef')).toBe('1234567890…');
    expect(shortId('abc')).toBe('abc');
  });
});
