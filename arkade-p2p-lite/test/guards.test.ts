import {
  EscrowMismatchError,
  assertSameFingerprint,
  assertTimeoutWindow,
  compareFingerprints,
} from '../src/lib/trade/guards';
import {
  buildTakeEnvelope,
  buildTermsEnvelope,
  tradeIdForOrder,
  tradeRoles,
} from '../src/lib/trade/roles';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

const fingerprint = () => ({
  address: 'tark1escrow',
  parametersHash: 'c'.repeat(64),
  programHash: 'd'.repeat(64),
});

describe('escrow fingerprints', () => {
  it('accepts identical fingerprints', () => {
    expect(compareFingerprints(fingerprint(), fingerprint())).toEqual([]);
    expect(() => assertSameFingerprint(fingerprint(), fingerprint())).not.toThrow();
  });

  it('reports every difference', () => {
    const remote = {
      ...fingerprint(),
      address: 'tark1otra',
      programHash: 'e'.repeat(64),
    };
    expect(compareFingerprints(fingerprint(), remote)).toEqual([
      'dirección',
      'programa',
    ]);
    expect(() => assertSameFingerprint(fingerprint(), remote)).toThrow(
      EscrowMismatchError
    );
  });
});

describe('timeout window', () => {
  const now = 1_700_000_000;
  it('accepts a short future timeout', () => {
    expect(() => assertTimeoutWindow(now + 1800, now)).not.toThrow();
  });
  it('rejects past, immediate, and excessive timeouts', () => {
    expect(() => assertTimeoutWindow(now - 1, now)).toThrow();
    expect(() => assertTimeoutWindow(now + 30, now)).toThrow();
    expect(() => assertTimeoutWindow(now + 8 * 24 * 3600, now)).toThrow();
  });
});

describe('trade roles', () => {
  it('maps a sell order to maker-seller, taker-buyer', () => {
    expect(tradeRoles({ side: 'sell', makerPubkey: A }, B)).toEqual({
      satsSellerNostrPubkey: A,
      fiatBuyerNostrPubkey: B,
    });
  });

  it('maps a buy order to maker-buyer, taker-seller', () => {
    expect(tradeRoles({ side: 'buy', makerPubkey: A }, B)).toEqual({
      satsSellerNostrPubkey: B,
      fiatBuyerNostrPubkey: A,
    });
  });

  it('rejects taking your own order', () => {
    expect(() => tradeRoles({ side: 'sell', makerPubkey: A }, A)).toThrow(
      /propia/
    );
  });

  it('derives the trade id from order and taker', () => {
    expect(tradeIdForOrder({ id: 'order' }, B)).toBe(
      tradeIdForOrder({ id: 'order' }, B)
    );
  });
});

describe('trade envelopes', () => {
  it('builds a valid take envelope', () => {
    const envelope = buildTakeEnvelope({
      tradeId: 'trade',
      orderId: 'order',
      from: B,
      arkadePubkey: 'c'.repeat(64),
      payoutAddress: 'tark1buyer',
      timeoutAt: 1_800_000_000,
    });
    expect(envelope.body.type).toBe('take');
    expect(envelope.from).toBe(B);
  });

  it('builds a valid terms envelope with the parameters hash', () => {
    const envelope = buildTermsEnvelope({
      tradeId: 'trade',
      orderId: 'order',
      from: A,
      arkadePubkey: 'd'.repeat(64),
      payoutAddress: 'tark1seller',
      parametersHash: 'e'.repeat(64),
      timeoutAt: 1_800_000_000,
    });
    expect(envelope.body.type).toBe('terms');
    expect(envelope.body).toMatchObject({ parametersHash: 'e'.repeat(64) });
  });
});
