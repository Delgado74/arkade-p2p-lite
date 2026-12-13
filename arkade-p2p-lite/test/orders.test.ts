import { buildOrderEvent, newOrderId, orderTags } from '../src/lib/nostr/orders';
import { parseOrderEvent } from '../src/lib/validation/schemas';
import { selectLatestOrders } from '../src/lib/trade/orders';

const SECRET = new Uint8Array(32).fill(7);

const input = (id = '0a1b2c3d') => ({
  id,
  side: 'sell' as const,
  sats: 10_000,
  fiatAmount: '100.00',
  currency: 'CUP' as const,
  paymentMethod: 'transferencia',
  expiresAt: 1_900_000_000,
});

describe('NIP-69 order events', () => {
  it('carries every required tag', () => {
    const tags = orderTags(input(), 'pending');
    const byName = Object.fromEntries(tags.map(([name, value]) => [name, value]));
    expect(byName).toMatchObject({
      d: '0a1b2c3d',
      k: 'sell',
      f: 'CUP',
      s: 'pending',
      amt: '10000',
      fa: '100.00',
      pm: 'transferencia',
      expires_at: '1900000000',
      expiration: '1900000000',
      network: 'mutinynet',
      y: 'arkade-p2p',
      z: 'order',
    });
  });

  it('signs an event that the parser accepts', () => {
    const event = buildOrderEvent(input(), 'pending', SECRET, 1_700_000_000);
    expect(event.kind).toBe(38383);
    expect(event.sig).toHaveLength(128);
    const order = parseOrderEvent(event, 1_700_000_001);
    expect(order.id).toBe('0a1b2c3d');
    expect(order.makerPubkey).toBe(event.pubkey);
  });

  it('rejects an invalid order id', () => {
    expect(() =>
      buildOrderEvent(input('not-hex'), 'pending', SECRET)
    ).toThrow(/hex/);
  });

  it('generates a stable-length random id', () => {
    const id = newOrderId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(newOrderId()).not.toBe(id);
  });
});

describe('order reconciliation', () => {
  it('keeps the newest event per d tag', () => {
    const older = buildOrderEvent(input(), 'pending', SECRET, 1_700_000_000);
    const newer = buildOrderEvent(input(), 'in-progress', SECRET, 1_700_000_100);
    const { orders, skipped } = selectLatestOrders([older, newer], 1_700_000_200);
    expect(skipped).toBe(0);
    expect(orders).toHaveLength(1);
    expect(orders[0].status).toBe('in-progress');
    expect(orders[0].createdAt).toBe(1_700_000_100);
  });

  it('skips malformed or foreign events', () => {
    const good = buildOrderEvent(input(), 'pending', SECRET, 1_700_000_000);
    const { orders, skipped } = selectLatestOrders(
      [good, { kind: 1 }, { ...good, tags: [['d', 'x']] }],
      1_700_000_100
    );
    expect(orders).toHaveLength(1);
    expect(skipped).toBe(2);
  });

  it('ignores an older duplicate', () => {
    const older = buildOrderEvent(input(), 'pending', SECRET, 1_700_000_000);
    const newer = buildOrderEvent(input(), 'in-progress', SECRET, 1_700_000_100);
    const { orders } = selectLatestOrders([newer, older], 1_700_000_200);
    expect(orders[0].status).toBe('in-progress');
  });

  it('does not let another maker overwrite an order with the same d tag', () => {
    const otherSecret = new Uint8Array(32).fill(8);
    const mine = buildOrderEvent(input('0a1b2c3d'), 'pending', SECRET, 1_700_000_000);
    const theirs = buildOrderEvent(
      input('0a1b2c3d'),
      'canceled',
      otherSecret,
      1_700_000_100
    );
    const { orders } = selectLatestOrders([mine, theirs], 1_700_000_200);
    expect(orders).toHaveLength(2);
    expect(orders.find(o => o.makerPubkey === mine.pubkey)?.status).toBe('pending');
  });
});
