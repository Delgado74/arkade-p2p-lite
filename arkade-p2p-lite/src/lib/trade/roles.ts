/**
 * Roles del comercio. La orden `sell` la publica el vendedor de sats; la orden
 * `buy` la publica el comprador de sats. Nunca se deduce por quién inicia.
 */
import {
  tradeEnvelopeSchema,
  type Order,
  type Side,
  type TradeEnvelope,
} from '../validation/schemas';
import { tradeIdFor } from './ids';

export type TradeRoles = {
  satsSellerNostrPubkey: string;
  fiatBuyerNostrPubkey: string;
};

export function tradeRoles(
  order: Pick<Order, 'side' | 'makerPubkey'>,
  takerNostrPubkey: string
): TradeRoles {
  if (order.makerPubkey === takerNostrPubkey) {
    throw new Error('No puedes tomar tu propia orden.');
  }
  return order.side === 'sell'
    ? {
        satsSellerNostrPubkey: order.makerPubkey,
        fiatBuyerNostrPubkey: takerNostrPubkey,
      }
    : {
        satsSellerNostrPubkey: takerNostrPubkey,
        fiatBuyerNostrPubkey: order.makerPubkey,
      };
}

/** El taker siempre es quien inicia el comercio. */
export const tradeIdForOrder = (order: Pick<Order, 'id'>, takerPubkey: string) =>
  tradeIdFor(order.id, takerPubkey);

export type TakeBody = {
  type: 'take';
  nostrPubkey: string;
  arkadePubkey: string;
  payoutAddress: string;
  acceptedTerms: boolean;
  timeoutAt?: number;
};

export function buildTakeEnvelope(input: {
  tradeId: string;
  orderId: string;
  from: string;
  arkadePubkey: string;
  payoutAddress: string;
  timeoutAt?: number;
}): TradeEnvelope {
  return tradeEnvelopeSchema.parse({
    v: 1,
    type: 'trade',
    tradeId: input.tradeId,
    orderId: input.orderId,
    from: input.from,
    body: {
      type: 'take',
      nostrPubkey: input.from,
      arkadePubkey: input.arkadePubkey,
      payoutAddress: input.payoutAddress,
      acceptedTerms: true,
      ...(input.timeoutAt ? { timeoutAt: input.timeoutAt } : {}),
    },
  });
}

export function buildTermsEnvelope(input: {
  tradeId: string;
  orderId: string;
  from: string;
  arkadePubkey: string;
  payoutAddress: string;
  parametersHash: string;
  timeoutAt: number;
  escrowAddress?: string;
  arbiterArkadePubkeys?: [string, string, string];
}): TradeEnvelope {
  return tradeEnvelopeSchema.parse({
    v: 1,
    type: 'trade',
    tradeId: input.tradeId,
    orderId: input.orderId,
    from: input.from,
    body: {
      type: 'terms',
      tradeId: input.tradeId,
      arkadePubkey: input.arkadePubkey,
      payoutAddress: input.payoutAddress,
      parametersHash: input.parametersHash,
      timeoutAt: input.timeoutAt,
      ...(input.escrowAddress ? { escrowAddress: input.escrowAddress } : {}),
      ...(input.arbiterArkadePubkeys
        ? { arbiterArkadePubkeys: input.arbiterArkadePubkeys }
        : {}),
    },
  });
}

export function buildEscrowDerivedEnvelope(input: {
  tradeId: string;
  orderId: string;
  from: string;
  escrowAddress: string;
  parametersHash: string;
  programHash: string;
}): TradeEnvelope {
  return tradeEnvelopeSchema.parse({
    v: 1,
    type: 'trade',
    tradeId: input.tradeId,
    orderId: input.orderId,
    from: input.from,
    body: {
      type: 'escrow_derived',
      tradeId: input.tradeId,
      escrowAddress: input.escrowAddress,
      parametersHash: input.parametersHash,
      programHash: input.programHash,
    },
  });
}

export const isSatsSeller = (
  roles: TradeRoles,
  pubkey: string
): boolean => roles.satsSellerNostrPubkey === pubkey;

export const sideLabel = (side: Side): string =>
  side === 'sell' ? 'Vende sats' : 'Compra sats';
