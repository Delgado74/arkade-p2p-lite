/**
 * Construcción y firma de órdenes NIP-69. La orden es pública: no contiene
 * claves ni datos de pago privados.
 */
import { finalizeEvent, type Event } from 'nostr-tools';
import { randomBytes } from '@noble/hashes/utils.js';
import { NETWORK, ORDER_KIND } from '../../constants/network';
import {
  orderInputSchema,
  type OrderInput,
  type OrderStatus,
} from '../validation/schemas';

export type OrderEventInput = OrderInput & { id: string };

/** Identificador estable para que una reposición de estado reemplace la orden. */
export function newOrderId(): string {
  return Array.from(randomBytes(16))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function orderTags(
  input: OrderEventInput,
  status: OrderStatus
): string[][] {
  return [
    ['d', input.id],
    ['k', input.side],
    ['f', input.currency],
    ['s', status],
    ['amt', String(input.sats)],
    ['fa', input.fiatAmount],
    ['pm', input.paymentMethod],
    ['expires_at', String(input.expiresAt)],
    ['expiration', String(input.expiresAt)],
    ['network', NETWORK.name],
    ['layer', 'arkade'],
    ['y', 'arkade-p2p'],
    ['z', 'order'],
  ];
}

export function buildOrderEvent(
  input: OrderEventInput,
  status: OrderStatus,
  secretKey: Uint8Array,
  createdAt: number = Math.floor(Date.now() / 1000)
): Event {
  orderInputSchema.parse({
    side: input.side,
    sats: input.sats,
    fiatAmount: input.fiatAmount,
    currency: input.currency,
    paymentMethod: input.paymentMethod,
    expiresAt: input.expiresAt,
  });
  if (!/^[0-9a-f]{8,64}$/.test(input.id)) {
    throw new Error('El id de la orden debe ser hex de 8 a 64 caracteres.');
  }
  return finalizeEvent(
    {
      kind: ORDER_KIND,
      created_at: createdAt,
      content: '',
      tags: orderTags(input, status),
    },
    secretKey
  );
}
