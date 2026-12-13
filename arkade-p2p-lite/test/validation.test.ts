import { finalizeEvent } from 'nostr-tools';
import {
  fiatAmountSchema,
  orderInputSchema,
  parseOrderEvent,
  paymentMethodSchema,
} from '../src/lib/validation/schemas';

const SECRET = new Uint8Array(32).fill(9);

const event = (tags: string[][], overrides: Record<string, unknown> = {}) => {
  const signed = finalizeEvent(
    {
      created_at: 1_700_000_000,
      kind: 38383,
      tags,
      content: '',
    },
    SECRET
  );
  return { ...signed, ...overrides };
};

const validTags = () => [
  ['d', 'order-1'],
  ['k', 'sell'],
  ['f', 'CUP'],
  ['s', 'pending'],
  ['amt', '10000'],
  ['fa', '100.00'],
  ['pm', 'transferencia'],
  ['expires_at', '1800000000'],
  ['network', 'mutinynet'],
  ['layer', 'arkade'],
  ['y', 'arkade-p2p'],
  ['z', 'order'],
];

describe('order parsing', () => {
  it('parses a valid pending order', () => {
    const order = parseOrderEvent(event(validTags()), 1_700_000_001);
    expect(order).toMatchObject({
      id: 'order-1',
      side: 'sell',
      currency: 'CUP',
      sats: 10_000,
      paymentMethod: 'transferencia',
      status: 'pending',
    });
  });

  it('rejects duplicated tags', () => {
    expect(() =>
      parseOrderEvent(event([...validTags(), ['s', 'pending']]))
    ).toThrow(/duplicada/);
  });

  it('rejects an unsupported currency', () => {
    const tags = validTags().map(tag =>
      tag[0] === 'f' ? ['f', 'GBP'] : tag
    );
    expect(() => parseOrderEvent(event(tags))).toThrow();
  });

  it('rejects an expired pending order', () => {
    expect(() => parseOrderEvent(event(validTags()), 1_900_000_000)).toThrow(
      /expiró/
    );
  });

  it('rejects another network', () => {
    const tags = validTags().map(tag =>
      tag[0] === 'network' ? ['network', 'bitcoin'] : tag
    );
    expect(() => parseOrderEvent(event(tags))).toThrow(/mutinynet/);
  });

  it('rejects an unknown status', () => {
    const tags = validTags().map(tag =>
      tag[0] === 's' ? ['s', 'open'] : tag
    );
    expect(() => parseOrderEvent(event(tags))).toThrow(/Estado/);
  });

  it('rejects a tampered order event signature', () => {
    const tampered = event(validTags(), { content: 'forged' });
    expect(() => parseOrderEvent(tampered, 1_700_000_001)).toThrow(/firma/);
  });
});

describe('scalar validation', () => {
  it('accepts two decimals and rejects three', () => {
    expect(fiatAmountSchema.parse('10.25')).toBe('10.25');
    expect(() => fiatAmountSchema.parse('10.255')).toThrow();
    expect(() => fiatAmountSchema.parse('0')).toThrow();
  });

  it('rejects control characters in the payment method', () => {
    expect(paymentMethodSchema.parse('  transferencia  ')).toBe('transferencia');
    expect(() => paymentMethodSchema.parse('pago\u0000')).toThrow();
    expect(() => paymentMethodSchema.parse('')).toThrow();
  });

  it('enforces the sats minimum', () => {
    expect(() =>
      orderInputSchema.parse({
        side: 'buy',
        sats: 499,
        fiatAmount: '1.00',
        currency: 'USD',
        paymentMethod: 'efectivo',
        expiresAt: 1_800_000_000,
      })
    ).toThrow();
  });
});
