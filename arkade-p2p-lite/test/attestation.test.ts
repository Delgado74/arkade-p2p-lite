import { generateSecretKey, getPublicKey, type Event } from 'nostr-tools';
import { schnorr } from '@noble/curves/secp256k1.js';
import { fromHex, toHex } from '../src/lib/crypto/hash';
import {
  ATTESTATION_KIND,
  ATTESTATION_TAG,
  DEFAULT_STATEMENT,
  MAX_STATEMENT_LENGTH,
  arbiterBindingDigest,
  buildAttestationEvent,
  parseAttestationEvent,
} from '../src/lib/arbiters/attestation';

const ARKADE = 'ab'.repeat(32);
const NOW = 1_800_000_000;

function keys() {
  const secret = generateSecretKey();
  return { secret, pubkey: getPublicKey(secret) };
}

const arbiter = keys();
const outsider = keys();

function event(overrides: { createdAt?: number; since?: number } = {}): Event {
  return buildAttestationEvent(
    { arkadePubkey: ARKADE, since: overrides.since },
    arbiter.secret,
    overrides.createdAt ?? NOW
  );
}

describe('arbiter attestation', () => {
  it('builds a minimal, addressable event bound to the Arkade key', () => {
    const built = event();
    expect(built.kind).toBe(ATTESTATION_KIND);
    expect(built.tags).toEqual([
      ['d', ARKADE],
      ['t', ATTESTATION_TAG],
      ['n', 'mutinynet'],
    ]);
    expect(JSON.parse(built.content)).toEqual({
      arkadePubkey: ARKADE,
      network: 'mutinynet',
      since: NOW,
      statement: DEFAULT_STATEMENT,
    });
  });

  it('parses its own event and exposes the binding', () => {
    const parsed = parseAttestationEvent(event(), { now: NOW });
    expect(parsed).toMatchObject({
      arbiterPubkey: arbiter.pubkey,
      arkadePubkey: ARKADE,
      network: 'mutinynet',
      since: NOW,
      statement: DEFAULT_STATEMENT,
    });
  });

  it('accepts the expected npub and key, and rejects any mismatch', () => {
    const built = event();
    expect(
      parseAttestationEvent(built, {
        arbiterPubkey: arbiter.pubkey,
        arkadePubkey: ARKADE,
        now: NOW,
      })
    ).not.toBeNull();
    expect(
      parseAttestationEvent(built, { arbiterPubkey: outsider.pubkey, now: NOW })
    ).toBeNull();
    expect(
      parseAttestationEvent(built, { arkadePubkey: 'cd'.repeat(32), now: NOW })
    ).toBeNull();
  });

  it('rejects a different kind or a mismatched d tag', () => {
    expect(parseAttestationEvent({ ...event(), kind: 1 }, { now: NOW })).toBeNull();
    const built = buildAttestationEvent(
      { arkadePubkey: ARKADE },
      arbiter.secret,
      NOW
    );
    const tampered: Event = {
      ...built,
      tags: built.tags.map(tag =>
        tag[0] === 'd' ? ['d', 'cd'.repeat(32)] : tag
      ),
    };
    expect(parseAttestationEvent(tampered, { now: NOW })).toBeNull();
  });

  it('rejects a tag network that is not mutinynet', () => {
    const event = buildAttestationEvent(
      { arkadePubkey: ARKADE },
      arbiter.secret,
      NOW
    );
    const tampered: Event = {
      ...event,
      tags: event.tags.map(tag => (tag[0] === 'n' ? ['n', 'bitcoin'] : tag)),
    };
    expect(parseAttestationEvent(tampered, { now: NOW })).toBeNull();
  });

  it('rejects a content network that differs from the tag', () => {
    const event = buildAttestationEvent(
      { arkadePubkey: ARKADE },
      arbiter.secret,
      NOW
    );
    const content = JSON.parse(event.content);
    const tampered: Event = {
      ...event,
      content: JSON.stringify({ ...content, network: 'bitcoin' }),
    };
    expect(parseAttestationEvent(tampered, { now: NOW })).toBeNull();
  });

  it('rejects a signature from another key', () => {
    const event = buildAttestationEvent(
      { arkadePubkey: ARKADE },
      outsider.secret,
      NOW
    );
    expect(
      parseAttestationEvent(event, { arbiterPubkey: arbiter.pubkey, now: NOW })
    ).toBeNull();
  });

  it('rejects a future since, including via the expectation clock', () => {
    const built = event();
    expect(parseAttestationEvent(built, { now: NOW - 3600 })).toBeNull();
    expect(() => event({ since: NOW + 3600 })).toThrow();
  });

  it('rejects oversized or control-character statements', () => {
    const tooLong = 'x'.repeat(MAX_STATEMENT_LENGTH + 1);
    expect(() =>
      buildAttestationEvent(
        { arkadePubkey: ARKADE, statement: tooLong },
        arbiter.secret,
        NOW
      )
    ).toThrow();
    expect(() =>
      buildAttestationEvent(
        { arkadePubkey: ARKADE, statement: 'hola\u0007mundo' },
        arbiter.secret,
        NOW
      )
    ).toThrow();
  });

  it('allows rotating to a new Arkade key with a second attestation', () => {
    const next = 'cd'.repeat(32);
    const rotated = buildAttestationEvent(
      { arkadePubkey: next },
      arbiter.secret,
      NOW + 10
    );
    const parsed = parseAttestationEvent(rotated, {
      arbiterPubkey: arbiter.pubkey,
      now: NOW + 20,
    });
    expect(parsed?.arkadePubkey).toBe(next);
    expect(parsed?.eventId).not.toBe(event().id);
  });

  it('verifies cross-key proof of possession when arkadeSignature is provided', () => {
    const arkadeSecret = generateSecretKey();
    const arkadePubkey = toHex(schnorr.getPublicKey(arkadeSecret));
    const digest = fromHex(arbiterBindingDigest(arbiter.pubkey));
    const arkadeSignature = toHex(schnorr.sign(digest, arkadeSecret));

    const withProof = buildAttestationEvent(
      { arkadePubkey, arkadeSignature },
      arbiter.secret,
      NOW
    );
    const parsed = parseAttestationEvent(withProof, {
      arbiterPubkey: arbiter.pubkey,
      arkadePubkey,
      now: NOW,
      requireArkadeProof: true,
    });
    expect(parsed?.arkadeProofVerified).toBe(true);

    // Sin prueba falla si se exige requireArkadeProof.
    const withoutProof = buildAttestationEvent(
      { arkadePubkey },
      arbiter.secret,
      NOW
    );
    expect(
      parseAttestationEvent(withoutProof, { now: NOW, requireArkadeProof: true })
    ).toBeNull();

    // Con firma hecha por otra clave Arkade falla siempre.
    const wrongSig = toHex(schnorr.sign(digest, outsider.secret));
    const forged = buildAttestationEvent(
      { arkadePubkey, arkadeSignature: wrongSig },
      arbiter.secret,
      NOW
    );
    expect(parseAttestationEvent(forged, { now: NOW })).toBeNull();
  });
});
