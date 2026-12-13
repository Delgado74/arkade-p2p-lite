/**
 * Transporte Nostr: órdenes NIP-69 y DMs NIP-17. No decide estados ni mueve
 * fondos; solo publica, suscribe y valida la forma de los eventos.
 */
import { SimplePool, type Event, type Filter } from 'nostr-tools';
import { unwrapEvent, wrapEvent } from 'nostr-tools/nip17';
import {
  DEFAULT_RELAYS,
  DM_INNER_KIND,
  DM_WRAP_KIND,
  ORDER_KIND,
  RATING_KIND,
  RATING_TAG,
} from '../../constants/network';
import {
  hex64Schema,
  type OrderInput,
  type OrderStatus,
} from '../validation/schemas';
import { buildOrderEvent } from './orders';
import { buildRatingEvent, type RatingInput } from '../reputation';
import {
  ATTESTATION_KIND,
  ATTESTATION_TAG,
  buildAttestationEvent,
  type AttestationInput,
} from '../arbiters/attestation';
import {
  buildArbiterListEvent,
  type ArbiterListInput,
} from '../arbiters/list';
import { ARBITER_LIST_D, ARBITER_LIST_KIND } from '../../constants/arbiters';

export type OrderEventTemplate = OrderInput & { id: string };

export type Subscription = { close: () => void };

export type NostrClient = ReturnType<typeof createNostrClient>;

export function createNostrClient(options: {
  secretKey: Uint8Array;
  pubkey: string;
  relays?: readonly string[];
  /** Persiste el evento firmado cuando ningún relay lo acepta (outbox). */
  onUndelivered?: (event: Event) => Promise<void>;
}) {
  const relays = [...(options.relays ?? DEFAULT_RELAYS)];
  const pool = new SimplePool();
  let closed = false;

  const ensureOpen = () => {
    if (closed) throw new Error('El cliente Nostr está cerrado.');
  };

  const publish = async (event: Event): Promise<void> => {
    ensureOpen();
    const results = await Promise.allSettled(
      pool.publish(relays, event)
    );
    const delivered = results.some(result => result.status === 'fulfilled');
    if (!delivered) {
      if (options.onUndelivered) {
        await options.onUndelivered(event).catch(() => undefined);
      }
      throw new Error('Ningún relay aceptó el evento.');
    }
  };

  return {
    pubkey: options.pubkey,
    relays,

    /** Publica (o reemplaza, por `d`) una orden NIP-69. */
    async publishOrder(input: OrderEventTemplate, status: OrderStatus) {
      ensureOpen();
      const event = buildOrderEvent(input, status, options.secretKey);
      await publish(event);
      return event;
    },

    /** Publica un evento ya firmado; lo usa el outbox persistente. */
    async publishSigned(event: Event): Promise<void> {
      await publish(event);
    },

    /** Publica una valoración firmada de la contraparte de un comercio. */
    async publishRating(input: RatingInput) {
      ensureOpen();
      const event = buildRatingEvent(input, options.secretKey);
      await publish(event);
      return event;
    },

    /** Descarga las valoraciones recibidas por una pubkey. */
    async fetchRatings(pubkey: string): Promise<Event[]> {
      ensureOpen();
      hex64Schema.parse(pubkey);
      return pool.querySync(
        relays,
        {
          kinds: [RATING_KIND],
          '#p': [pubkey],
          '#t': [RATING_TAG],
          limit: 200,
        },
        { maxWait: 6_000 }
      );
    },

    /** Publica la atestación que ata este npub a una clave Arkade. */
    async publishAttestation(input: AttestationInput) {
      ensureOpen();
      const event = buildAttestationEvent(input, options.secretKey);
      await publish(event);
      return event;
    },

    /** Descarga las atestaciones de una clave Arkade (una por autor). */
    async fetchAttestations(arkadePubkey: string): Promise<Event[]> {
      ensureOpen();
      hex64Schema.parse(arkadePubkey);
      return pool.querySync(
        relays,
        {
          kinds: [ATTESTATION_KIND],
          '#d': [arkadePubkey],
          '#t': [ATTESTATION_TAG],
          limit: 50,
        },
        { maxWait: 6_000 }
      );
    },

    /** Descarga las listas curadas publicadas por el mantenedor. */
    async fetchArbiterLists(): Promise<Event[]> {
      ensureOpen();
      return pool.querySync(
        relays,
        {
          kinds: [ARBITER_LIST_KIND],
          '#d': [ARBITER_LIST_D],
          limit: 10,
        },
        { maxWait: 6_000 }
      );
    },

    /** Publica una nueva versión de la lista curada de árbitros (solo mantenedor). */
    async publishArbiterList(input: ArbiterListInput) {
      ensureOpen();
      const event = buildArbiterListEvent(input, options.secretKey);
      await publish(event);
      return event;
    },

    /** Suscribe al libro público de arkade-p2p. */
    subscribeOrders(onEvent: (event: Event) => void): Subscription {
      ensureOpen();
      const filter: Filter = {
        kinds: [ORDER_KIND],
        '#y': ['arkade-p2p'],
        limit: 200,
      };
      return pool.subscribeMany(relays, filter, {
        onevent: onEvent,
        onclose: reasons => {
          if (reasons.length) console.warn('Suscripción de órdenes cerrada.');
        },
      });
    },

    /**
     * Envía una DM NIP-17 al par y una copia a uno mismo. La copia permite
     * recuperar el mensaje desde relays tras reinstalar la app.
     */
    async sendDirectMessage(
      recipientPubkey: string,
      envelope: unknown
    ): Promise<void> {
      ensureOpen();
      hex64Schema.parse(recipientPubkey);
      const message = JSON.stringify(envelope);
      const wrapped = [
        wrapEvent(options.secretKey, { publicKey: recipientPubkey }, message),
        wrapEvent(options.secretKey, { publicKey: options.pubkey }, message),
      ];
      await Promise.all(wrapped.map(event => publish(event)));
    },

    /** Suscribe a los sobres NIP-17 dirigidos al usuario. */
    subscribeDirectMessages(
      onEnvelope: (inner: {
        id: string;
        pubkey: string;
        created_at: number;
        kind: number;
        content: string;
      }) => void
    ): Subscription {
      ensureOpen();
      const filter: Filter = {
        kinds: [DM_WRAP_KIND],
        '#p': [options.pubkey],
        limit: 200,
      };
      return pool.subscribeMany(relays, filter, {
        onevent: event => {
          try {
            const rumor = unwrapEvent(event, options.secretKey);
            if (rumor.kind !== DM_INNER_KIND) return;
            onEnvelope({
              id: rumor.id,
              pubkey: rumor.pubkey,
              created_at: rumor.created_at,
              kind: rumor.kind,
              content: rumor.content,
            });
          } catch {
            // Sobres para otras claves o corruptos: se ignoran sin loguear.
          }
        },
        onclose: reasons => {
          if (reasons.length) console.warn('Suscripción de DMs cerrada.');
        },
      });
    },

    close() {
      if (closed) return;
      closed = true;
      pool.close(relays);
    },
  };
}
