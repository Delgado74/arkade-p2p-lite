/**
 * Atestación de árbitro (v0.4).
 *
 * Un árbitro publica un evento Nostr firmado con su npub que ata esa identidad
 * a su clave pública Arkade. El comprador comprueba la atestación antes de
 * aceptar el panel de una orden.
 *
 * La atestación NO prueba honestidad: solo prueba que quien controla el npub
 * controla también esa clave Arkade. Es el eslabón que impide que un vendedor
 * nombre claves de terceros sin su consentimiento.
 *
 * Evento:
 *   kind 38385, addressable con d = arkadePubkey
 *   tags: ["d", arkadePubkey], ["t", "arkade-p2p-arbiter"], ["n", network]
 *   content: {"arkadePubkey","network","since","statement"}
 */
import {
  finalizeEvent,
  getEventHash,
  verifyEvent,
  type Event,
} from 'nostr-tools';
import { schnorr } from '@noble/curves/secp256k1.js';
import { NETWORK } from '../../constants/network';
import { fromHex, sha256Hex } from '../crypto/hash';
import { hex64Schema, xOnlyPubkeySchema } from '../validation/schemas';

export const ATTESTATION_KIND = 38385;
export const ATTESTATION_TAG = 'arkade-p2p-arbiter';
/** Tolerancia de reloj al rechazar un `since` en el futuro. */
export const MAX_CLOCK_SKEW_SECONDS = 300;
export const MAX_STATEMENT_LENGTH = 280;

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const SCHNORR_SIG_HEX = /^[0-9a-f]{128}$/;

/**
 * Digest que la clave Arkade del árbitro firma para demostrar control real
 * sobre `arkadePubkey` (proof of possession cruzada con su `npub`).
 */
export function arbiterBindingDigest(
  nostrPubkey: string,
  network: string = NETWORK.name
): string {
  return sha256Hex(`arkade-p2p:arbiter-bind:${nostrPubkey}:${network}`);
}

export type AttestationInput = {
  arkadePubkey: string;
  /** Por defecto, el momento de publicación. */
  since?: number;
  statement?: string;
  /**
   * Firma BIP340 Schnorr (128 hex) hecha con `arkadePubkey` sobre los 32 bytes
   * de `arbiterBindingDigest(nostrPubkey, network)`.
   */
  arkadeSignature?: string;
};

export type Attestation = {
  eventId: string;
  /** npub en hex que firmó la atestación. */
  arbiterPubkey: string;
  arkadePubkey: string;
  network: string;
  since: number;
  statement: string;
  createdAt: number;
  /** Verdadero si el evento incluye una firma válida de `arkadePubkey`. */
  arkadeProofVerified: boolean;
};

export type AttestationExpectation = {
  /** npub en hex tomada de la orden o de la lista curada. */
  arbiterPubkey?: string;
  /** Clave Arkade que la orden atribuye a ese árbitro. */
  arkadePubkey?: string;
  now?: number;
  /** Si es true, rechaza atestaciones sin prueba criptográfica de `arkadePubkey`. */
  requireArkadeProof?: boolean;
};

const isPositiveInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

/** Declaración por defecto: corta, sin datos personales ni promesas. */
export const DEFAULT_STATEMENT =
  'Actúo como árbitro de arkade-p2p en mutinynet.';

/** Construye y firma la atestación. */
export function buildAttestationEvent(
  input: AttestationInput,
  secretKey: Uint8Array,
  createdAt: number = Math.floor(Date.now() / 1000)
): Event {
  const arkadePubkey = xOnlyPubkeySchema.parse(input.arkadePubkey);
  const since = input.since ?? createdAt;
  if (!isPositiveInt(since)) {
    throw new Error('`since` debe ser un entero positivo.');
  }
  if (since > createdAt + MAX_CLOCK_SKEW_SECONDS) {
    throw new Error('`since` no puede estar en el futuro.');
  }
  const statement = (input.statement ?? DEFAULT_STATEMENT).trim();
  if (statement.length === 0 || statement.length > MAX_STATEMENT_LENGTH) {
    throw new Error(
      `La declaración debe tener entre 1 y ${MAX_STATEMENT_LENGTH} caracteres.`
    );
  }
  if (CONTROL_CHARS.test(statement)) {
    throw new Error('La declaración contiene caracteres de control.');
  }
  let arkadeSignature: string | undefined;
  if (input.arkadeSignature !== undefined) {
    if (!SCHNORR_SIG_HEX.test(input.arkadeSignature)) {
      throw new Error('`arkadeSignature` debe ser una firma Schnorr de 128 hex.');
    }
    arkadeSignature = input.arkadeSignature;
  }
  const payload: Record<string, unknown> = {
    arkadePubkey,
    network: NETWORK.name,
    since,
    statement,
    ...(arkadeSignature ? { arkadeSignature } : {}),
  };
  return finalizeEvent(
    {
      kind: ATTESTATION_KIND,
      created_at: createdAt,
      content: JSON.stringify(payload),
      tags: [
        ['d', arkadePubkey],
        ['t', ATTESTATION_TAG],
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
 * Valida forma, firma y vínculo. Devuelve null para cualquier evento no válido;
 * nunca lanza, porque el evento llega de un relay no confiable.
 */
export function parseAttestationEvent(
  event: Event,
  expected: AttestationExpectation = {}
): Attestation | null {
  try {
    if (event.kind !== ATTESTATION_KIND) return null;
    // `verifyEvent` valida la firma contra `id`; recalcular el hash impide
    // aceptar un evento con contenido manipulado.
    if (getEventHash(event) !== event.id) return null;
    if (!verifyEvent(event)) return null;

    const d = singleTag(event, 'd');
    const t = event.tags
      .filter(tag => tag[0] === 't')
      .map(tag => tag[1] ?? '');
    const networkTag = singleTag(event, 'n');
    if (!d || !t.includes(ATTESTATION_TAG) || !networkTag) return null;
    if (!hex64Schema.safeParse(d).success) return null;
    if (networkTag !== NETWORK.name) return null;

    const content: unknown = JSON.parse(event.content);
    if (!content || typeof content !== 'object') return null;
    const {
      arkadePubkey,
      network,
      since,
      statement,
      arkadeSignature,
    } = content as Record<string, unknown>;
    if (typeof arkadePubkey !== 'string' || arkadePubkey !== d) return null;
    if (!xOnlyPubkeySchema.safeParse(arkadePubkey).success) return null;
    if (network !== NETWORK.name) return null;
    if (!isPositiveInt(since)) return null;
    if (since > event.created_at + MAX_CLOCK_SKEW_SECONDS) return null;
    if (typeof statement !== 'string') return null;
    const trimmed = statement.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_STATEMENT_LENGTH) {
      return null;
    }
    if (CONTROL_CHARS.test(trimmed)) return null;

    let arkadeProofVerified = false;
    if (arkadeSignature !== undefined) {
      if (typeof arkadeSignature !== 'string' || !SCHNORR_SIG_HEX.test(arkadeSignature)) {
        return null;
      }
      const digest = fromHex(arbiterBindingDigest(event.pubkey, network));
      const valid = schnorr.verify(
        fromHex(arkadeSignature),
        digest,
        fromHex(arkadePubkey)
      );
      if (!valid) return null;
      arkadeProofVerified = true;
    } else if (expected.requireArkadeProof) {
      return null;
    }

    const now = expected.now ?? Math.floor(Date.now() / 1000);
    if (since > now + MAX_CLOCK_SKEW_SECONDS) return null;

    if (expected.arbiterPubkey && event.pubkey !== expected.arbiterPubkey) {
      return null;
    }
    if (expected.arkadePubkey && arkadePubkey !== expected.arkadePubkey) {
      return null;
    }

    return {
      eventId: event.id,
      arbiterPubkey: event.pubkey,
      arkadePubkey,
      network,
      since,
      statement: trimmed,
      createdAt: event.created_at,
      arkadeProofVerified,
    };
  } catch {
    return null;
  }
}
