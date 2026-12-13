/**
 * Esquemas de validación para todo dato que entra desde fuera: eventos de
 * relay, DMs, formularios y parámetros del escrow. La UI nunca confía en la
 * forma de un objeto sin pasar por aquí.
 */
import { z } from 'zod';
import { getEventHash, verifyEvent, type Event } from 'nostr-tools';
import {
  MAX_PAYMENT_METHOD_LENGTH,
  MIN_SATS,
  NETWORK,
} from '../../constants/network';

export const currencySchema = z.enum(['CUP', 'USD', 'EUR']);
export type Currency = z.infer<typeof currencySchema>;

export const sideSchema = z.enum(['buy', 'sell']);
export type Side = z.infer<typeof sideSchema>;

export const orderStatusSchema = z.enum([
  'pending',
  'in-progress',
  'success',
  'canceled',
  'expired',
]);
export type OrderStatus = z.infer<typeof orderStatusSchema>;

export const satsSchema = z
  .number()
  .int('El monto en sats debe ser entero.')
  .min(MIN_SATS, `El mínimo es ${MIN_SATS} sats.`);

/** Decimal positivo con como máximo dos decimales. */
export const fiatAmountSchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, 'Usa un decimal positivo con hasta 2 decimales.')
  .refine(value => Number(value) > 0, 'El monto fiat debe ser mayor que cero.');

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Texto libre del maker: preferencia de pago, no una instrucción de cobro. */
export const paymentMethodSchema = z
  .string()
  .trim()
  .min(1, 'Describe el método de pago.')
  .max(
    MAX_PAYMENT_METHOD_LENGTH,
    `Máximo ${MAX_PAYMENT_METHOD_LENGTH} caracteres.`
  )
  .refine(
    value => !CONTROL_CHARS.test(value),
    'El método de pago contiene caracteres de control.'
  );

export const hex64Schema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'Se esperaba una clave pública de 64 hex.');

export const xOnlyPubkeySchema = hex64Schema;

export const unixSecondsSchema = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);

/** Etiquetas NIP-69 mínimas para construir una orden. */
export const orderInputSchema = z.object({
  side: sideSchema,
  sats: satsSchema,
  fiatAmount: fiatAmountSchema,
  currency: currencySchema,
  paymentMethod: paymentMethodSchema,
  expiresAt: unixSecondsSchema,
});
export type OrderInput = z.infer<typeof orderInputSchema>;

/** Orden ya publicada, leída de un evento firmado. */
export const orderSchema = orderInputSchema.extend({
  id: z.string().min(1),
  eventId: hex64Schema,
  makerPubkey: hex64Schema,
  status: orderStatusSchema,
  createdAt: unixSecondsSchema,
  rawEvent: z.string().min(1),
  /** Dirección local del maker; no se publica en el evento NIP-69. */
  payoutAddress: z.string().startsWith('tark1').nullable().optional(),
});
export type Order = z.infer<typeof orderSchema>;

function singleTagValue(
  tags: [string, string][],
  name: string
): string | undefined {
  const matches = tags.filter(([key]) => key === name);
  if (matches.length > 1) {
    throw new Error(`Etiqueta duplicada: ${name}`);
  }
  return matches[0]?.[1];
}

function requireTag(tags: [string, string][], name: string): string {
  const value = singleTagValue(tags, name);
  if (value === undefined || value === '') {
    throw new Error(`Falta la etiqueta ${name}.`);
  }
  return value;
}

/** Forma mínima de un evento Nostr que necesitamos validar. */
export const nostrEventSchema = z.object({
  id: hex64Schema,
  pubkey: hex64Schema,
  created_at: z.number().int().nonnegative(),
  kind: z.number().int().nonnegative(),
  tags: z.array(z.array(z.string())),
  content: z.string(),
  sig: z.string().regex(/^[0-9a-f]{128}$/),
});
export type NostrEvent = z.infer<typeof nostrEventSchema>;

/**
 * Convierte un evento kind 38383 en una orden validada. Lanza si falta una
 * etiqueta, hay duplicados o algún valor está fuera de rango.
 */
export function parseOrderEvent(
  eventInput: unknown,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): Order {
  const event = nostrEventSchema.parse(eventInput);
  if (event.kind !== 38383) {
    throw new Error(`Kind inesperado para una orden: ${event.kind}.`);
  }
  if (getEventHash(event as Event) !== event.id || !verifyEvent(event as Event)) {
    throw new Error('La firma del evento de orden no es válida.');
  }

  const tags = event.tags
    .filter(item => item.length >= 2)
    .map(item => [item[0], item[1]] as [string, string]);

  if (requireTag(tags, 'y') !== 'arkade-p2p') {
    throw new Error('La orden no es de arkade-p2p.');
  }
  if (requireTag(tags, 'z') !== 'order') {
    throw new Error('La orden no tiene z=order.');
  }
  if (requireTag(tags, 'network') !== NETWORK.name) {
    throw new Error('La orden no es de mutinynet.');
  }

  const status = requireTag(tags, 's');
  if (!orderStatusSchema.safeParse(status).success) {
    throw new Error(`Estado de orden desconocido: ${status}.`);
  }

  const side = requireTag(tags, 'k');
  const currency = requireTag(tags, 'f');
  const sats = Number(requireTag(tags, 'amt'));
  const fiatAmount = requireTag(tags, 'fa');
  const paymentMethod = requireTag(tags, 'pm');
  const expiresAt = Number(requireTag(tags, 'expires_at'));

  const parsed = orderSchema.parse({
    id: requireTag(tags, 'd'),
    eventId: event.id,
    makerPubkey: event.pubkey,
    side,
    sats,
    fiatAmount,
    currency,
    paymentMethod,
    status,
    expiresAt,
    createdAt: event.created_at,
    rawEvent: JSON.stringify(event),
  });

  if (parsed.status === 'pending' && parsed.expiresAt <= nowSeconds) {
    throw new Error('La orden ya expiró.');
  }

  return parsed;
}

export const tradeMessageTypeSchema = z.enum([
  'take',
  'terms',
  'escrow_derived',
  'funded',
  'fiat_sent',
  'released',
  'refunded',
  'cancel',
  'chat',
]);
export type TradeMessageType = z.infer<typeof tradeMessageTypeSchema>;

/** Sobre interior de una DM de comercio. `body` se valida por tipo después. */
export const tradeEnvelopeSchema = z.object({
  v: z.literal(1),
  type: z.literal('trade'),
  tradeId: z.string().min(1),
  orderId: z.string().min(1),
  from: hex64Schema,
  body: z
    .object({
      type: tradeMessageTypeSchema,
    })
    .passthrough(),
});
export type TradeEnvelope = z.infer<typeof tradeEnvelopeSchema>;

export const takeBodySchema = z
  .object({
    type: z.literal('take'),
    nostrPubkey: hex64Schema,
    arkadePubkey: xOnlyPubkeySchema,
    payoutAddress: z.string().startsWith('tark1'),
    acceptedTerms: z.boolean(),
    timeoutAt: unixSecondsSchema.optional(),
  })
  .passthrough();

export const termsBodySchema = z
  .object({
    type: z.literal('terms'),
    tradeId: z.string().min(1),
    arkadePubkey: xOnlyPubkeySchema,
    payoutAddress: z.string().startsWith('tark1'),
    parametersHash: hex64Schema,
    timeoutAt: unixSecondsSchema.optional(),
    escrowAddress: z.string().startsWith('tark1').optional(),
    arbiterArkadePubkeys: z.array(xOnlyPubkeySchema).length(3).optional(),
  })
  .passthrough();

export const escrowDerivedBodySchema = z
  .object({
    type: z.literal('escrow_derived'),
    tradeId: z.string().min(1),
    escrowAddress: z.string().startsWith('tark1'),
    parametersHash: hex64Schema,
    programHash: hex64Schema,
  })
  .passthrough();

export const fundedBodySchema = z
  .object({
    type: z.literal('funded'),
    tradeId: z.string().min(1),
    escrowAddress: z.string().startsWith('tark1'),
    sats: z.number().int().min(500),
    fundingTxid: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .passthrough();

export const fiatSentBodySchema = z
  .object({
    type: z.literal('fiat_sent'),
    tradeId: z.string().min(1),
    fiatAmount: z.string().min(1),
    currency: currencySchema,
    paymentMethod: z.string().min(1),
  })
  .passthrough();

export const releasedBodySchema = z
  .object({
    type: z.literal('released'),
    tradeId: z.string().min(1),
    releaseTxid: z.string().regex(/^[0-9a-f]{64}$/),
    escrowAddress: z.string().startsWith('tark1').optional(),
  })
  .passthrough();

export const refundedBodySchema = z
  .object({
    type: z.literal('refunded'),
    tradeId: z.string().min(1),
    cancelTxid: z.string().regex(/^[0-9a-f]{64}$/),
    escrowAddress: z.string().startsWith('tark1').optional(),
  })
  .passthrough();

/**
 * Aborto sin fondos: cualquiera de las partes cierra el comercio antes de que
 * el escrow reciba sats. No toca la cadena y no necesita timeout.
 */
export const cancelBodySchema = z
  .object({
    type: z.literal('cancel'),
    tradeId: z.string().min(1),
    reason: z.string().trim().max(200).optional(),
  })
  .passthrough();

/** Mensaje privado entre las partes (datos de pago, coordinación). */
export const chatBodySchema = z
  .object({
    type: z.literal('chat'),
    tradeId: z.string().min(1),
    text: z
      .string()
      .trim()
      .min(1, 'El mensaje está vacío.')
      .max(1000, 'El mensaje es demasiado largo.')
      .refine(
        value =>
          !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value),
        'El mensaje contiene caracteres de control.'
      ),
  })
  .passthrough();
