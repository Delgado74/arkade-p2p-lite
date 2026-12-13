/**
 * Flujo de toma de una orden (US2).
 *
 * El taker envía un `take` con su identidad Arkade. El maker responde con
 * `terms`: los parámetros completos, el hash canónico y la dirección derivada.
 * El taker reconstruye el acuerdo y bloquea el comercio si algo no coincide.
 * Ningún fondo se mueve en este módulo.
 */
import type { Arkade } from '@arkade-os/sdk';
import { DEFAULT_OPERATOR_EXIT_DELAY, NETWORK } from '../../constants/network';
import {
  embeddedArbiterList,
  loadCachedArbiterList,
} from '../arbiters/list';
import { toHex } from '../crypto/hash';
import {
  buildAgreement,
  canonicalAgreementJson,
  parametersHash,
  type EscrowAgreement,
} from '../escrow/agreement';
import { deriveEscrow, escrowPayouts } from '../escrow/derive';
import { assertPayoutAddress } from '../escrow/address';
import { handleRefundedEnvelope } from '../escrow/cancel';
import { handleFundedEnvelope } from '../escrow/fund';
import { escrowProgramHash } from '../escrow/provider';
import { handleReleasedEnvelope } from '../escrow/release';
import {
  getAgreement,
  getOrder,
  getTrade,
  insertTrade,
  nowIso,
  saveAgreement,
  updateOrderStatus,
  updateTrade,
  type TradeRow,
} from '../storage/repositories';
import {
  cancelBodySchema,
  chatBodySchema,
  escrowDerivedBodySchema,
  fiatSentBodySchema,
  fundedBodySchema,
  refundedBodySchema,
  releasedBodySchema,
  takeBodySchema,
  termsBodySchema,
  tradeEnvelopeSchema,
  type Order,
  type TradeEnvelope,
} from '../validation/schemas';
import { handleChatEnvelope } from './chat';
import { handleCancelEnvelope } from './abort';
import { assertSameFingerprint, assertTimeoutWindow } from './guards';
import type { DerivedTrade, TradeContext } from './context';
import { handleFiatSentEnvelope } from './fiatSent';
import {
  buildEscrowDerivedEnvelope,
  buildTakeEnvelope,
  buildTermsEnvelope,
  tradeIdForOrder,
  tradeRoles,
  type TradeRoles,
} from './roles';

export type { DerivedTrade, TradeContext } from './context';

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

const orderInputFor = (order: Order) => ({
  id: order.id,
  side: order.side,
  sats: order.sats,
  fiatAmount: order.fiatAmount,
  currency: order.currency,
  paymentMethod: order.paymentMethod,
  expiresAt: order.expiresAt,
});

function exitDelayFor(client: Arkade): number {
  return client.serverExitDelay === undefined
    ? DEFAULT_OPERATOR_EXIT_DELAY
    : Number(client.serverExitDelay);
}

async function activeArbiterPubkeys(
  ctx: TradeContext
): Promise<[string, string, string]> {
  const list = (await loadCachedArbiterList(ctx.db)) ?? embeddedArbiterList();
  const sorted = [...list.members.map(member => member.arkadePubkey)].sort();
  return [sorted[0], sorted[1], sorted[2]];
}

function buildAgreementFor(
  ctx: TradeContext,
  input: {
    order: Order;
    tradeId: string;
    roles: TradeRoles;
    sellerArkadePubkey: string;
    buyerArkadePubkey: string;
    sellerPayoutAddress: string;
    buyerPayoutAddress: string;
    arbiterArkadePubkeys: [string, string, string];
    timeoutAt: number;
  }
): EscrowAgreement {
  if (!ctx.client.emulatorKey) {
    throw new Error('El operador no ofrece un emulador configurado.');
  }
  return buildAgreement({
    tradeId: input.tradeId,
    orderId: input.order.id,
    programHash: escrowProgramHash(),
    satsSellerNostrPubkey: input.roles.satsSellerNostrPubkey,
    fiatBuyerNostrPubkey: input.roles.fiatBuyerNostrPubkey,
    satsSellerArkadePubkey: input.sellerArkadePubkey,
    fiatBuyerArkadePubkey: input.buyerArkadePubkey,
    releaseAuthorityPubkey: input.sellerArkadePubkey,
    arbiterArkadePubkeys: input.arbiterArkadePubkeys,
    sellerPayoutAddress: input.sellerPayoutAddress,
    buyerPayoutAddress: input.buyerPayoutAddress,
    sats: input.order.sats,
    timeoutAt: input.timeoutAt,
    operatorUrl: NETWORK.operatorUrl,
    emulatorUrl: NETWORK.emulatorUrl,
    operatorExitDelay: exitDelayFor(ctx.client),
    operatorServerKey: toHex(ctx.client.serverKey),
    emulatorKey: toHex(ctx.client.emulatorKey),
  });
}

/** Deriva, persiste y devuelve el escrow; nunca fondea. */
async function persistDerived(
  ctx: TradeContext,
  trade: TradeRow,
  agreement: EscrowAgreement
): Promise<DerivedTrade> {
  const derived = deriveEscrow(ctx.client, agreement);
  const hash = parametersHash(agreement);
  const payouts = escrowPayouts(agreement);
  await saveAgreement(
    ctx.db,
    trade.id,
    agreement,
    canonicalAgreementJson(agreement),
    hash,
    {
      seller: payouts.seller.program,
      buyer: payouts.buyer.program,
    },
    derived.address
  );
  await updateTrade(ctx.db, trade.id, {
    status: 'escrow_derived',
    escrowAddress: derived.address,
    escrowAgreementHash: hash,
    contractProgramHash: agreement.programHash,
  });
  return {
    trade: { ...trade, status: 'escrow_derived', escrowAddress: derived.address },
    agreement,
    address: derived.address,
    parametersHash: hash,
  };
}

async function createTradeRow(
  ctx: TradeContext,
  order: Order,
  roles: TradeRoles,
  tradeId: string,
  status: TradeRow['status'],
  payouts: {
    sellerPayoutAddress?: string | null;
    buyerPayoutAddress?: string | null;
  } = {}
): Promise<TradeRow> {
  const existing = await getTrade(ctx.db, tradeId);
  if (existing) {
    // Completa direcciones que aún no se conocían al crear la fila (el taker
    // no conoce la del maker hasta recibir `terms`).
    const patch: {
      sellerPayoutAddress?: string;
      buyerPayoutAddress?: string;
    } = {};
    if (!existing.sellerPayoutAddress && payouts.sellerPayoutAddress) {
      patch.sellerPayoutAddress = payouts.sellerPayoutAddress;
    }
    if (!existing.buyerPayoutAddress && payouts.buyerPayoutAddress) {
      patch.buyerPayoutAddress = payouts.buyerPayoutAddress;
    }
    if (Object.keys(patch).length > 0) {
      await updateTrade(ctx.db, tradeId, patch);
      return { ...existing, ...patch };
    }
    return existing;
  }

  const stamp = nowIso();
  const trade: TradeRow = {
    id: tradeId,
    orderId: order.id,
    satsSellerPubkey: roles.satsSellerNostrPubkey,
    fiatBuyerPubkey: roles.fiatBuyerNostrPubkey,
    sats: order.sats,
    fiatAmount: order.fiatAmount,
    currency: order.currency,
    paymentMethod: order.paymentMethod,
    status,
    escrowAddress: null,
    escrowAgreementHash: null,
    contractProgramHash: null,
    sellerPayoutAddress: payouts.sellerPayoutAddress ?? null,
    buyerPayoutAddress: payouts.buyerPayoutAddress ?? null,
    fundingTxid: null,
    releaseTxid: null,
    cancelTxid: null,
    fundedAt: null,
    fiatSentAt: null,
    releasedAt: null,
    refundedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
  await insertTrade(ctx.db, trade);
  return trade;
}

/** El taker inicia el comercio y envía su identidad Arkade al maker. */
export async function startTake(
  ctx: TradeContext,
  order: Order,
  payoutAddress: string = ctx.address
): Promise<TradeRow> {
  const self = ctx.wallet.nostr.pubkey;
  if (order.makerPubkey === self) throw new Error('No puedes tomar tu propia orden.');
  if (order.expiresAt <= nowSeconds()) throw new Error('La orden ya expiró.');

  const address = assertPayoutAddress(payoutAddress);
  const tradeId = tradeIdForOrder(order, self);
  const existing = await getTrade(ctx.db, tradeId);
  if (order.status !== 'pending' && !existing) {
    throw new Error('La orden ya no está pendiente.');
  }

  const roles = tradeRoles(order, self);
  const takerIsSeller = roles.satsSellerNostrPubkey === self;
  const trade = await createTradeRow(ctx, order, roles, tradeId, 'created', {
    sellerPayoutAddress: takerIsSeller ? address : null,
    buyerPayoutAddress: takerIsSeller ? null : address,
  });
  const timeoutAt = nowSeconds() + ctx.settings.tradeTimeoutSeconds;

  const envelope = buildTakeEnvelope({
    tradeId: trade.id,
    orderId: order.id,
    from: self,
    arkadePubkey: ctx.wallet.arkadePubkey,
    payoutAddress: address,
    timeoutAt,
  });
  await ctx.nostr.sendDirectMessage(order.makerPubkey, envelope);
  await updateTrade(ctx.db, trade.id, { status: 'taken' });
  return { ...trade, status: 'taken' };
}

/** El maker recibe el take, deriva el escrow y responde con los términos. */
export async function handleTakeEnvelope(
  ctx: TradeContext,
  envelope: TradeEnvelope,
  body: ReturnType<typeof takeBodySchema.parse>
): Promise<DerivedTrade> {
  const self = ctx.wallet.nostr.pubkey;
  const order = await getOrder(ctx.db, envelope.orderId);
  if (!order) throw new Error('Orden desconocida.');
  if (order.makerPubkey !== self) throw new Error('El take no es para esta orden.');
  if (body.nostrPubkey !== envelope.from) {
    throw new Error('La identidad del take no coincide con el remitente.');
  }
  const expectedTradeId = tradeIdForOrder(order, envelope.from);
  if (order.status !== 'pending') {
    const existingTrade = await getTrade(ctx.db, expectedTradeId);
    if (!existingTrade) throw new Error('La orden ya fue tomada por otra persona.');
  }
  if (expectedTradeId !== envelope.tradeId) {
    throw new Error('El tradeId no corresponde a la orden y al taker.');
  }

  const roles = tradeRoles(order, envelope.from);
  const isMakerSeller = order.side === 'sell';
  if (!order.payoutAddress) {
    throw new Error(
      'La orden no tiene dirección de cobro. Vuelve a publicarla con una dirección válida.'
    );
  }
  const makerPayoutAddress = assertPayoutAddress(order.payoutAddress);
  const takerPayoutAddress = assertPayoutAddress(body.payoutAddress);
  const trade = await createTradeRow(
    ctx,
    order,
    roles,
    expectedTradeId,
    'taken',
    {
      sellerPayoutAddress: isMakerSeller ? makerPayoutAddress : takerPayoutAddress,
      buyerPayoutAddress: isMakerSeller ? takerPayoutAddress : makerPayoutAddress,
    }
  );
  const existing = await getAgreement(ctx.db, trade.id);
  const now = nowSeconds();
  const timeoutAt =
    existing?.agreement.timeoutAt ??
    (order.side === 'sell'
      ? now + ctx.settings.tradeTimeoutSeconds
      : body.timeoutAt ?? now + ctx.settings.tradeTimeoutSeconds);
  assertTimeoutWindow(timeoutAt, now);

  const arbiterArkadePubkeys: [string, string, string] = existing
    ? [
        existing.agreement.arbiterArkadePubkeys[0],
        existing.agreement.arbiterArkadePubkeys[1],
        existing.agreement.arbiterArkadePubkeys[2],
      ]
    : await activeArbiterPubkeys(ctx);

  const agreement = buildAgreementFor(ctx, {
    order,
    tradeId: trade.id,
    roles,
    sellerArkadePubkey: isMakerSeller ? ctx.wallet.arkadePubkey : body.arkadePubkey,
    buyerArkadePubkey: isMakerSeller ? body.arkadePubkey : ctx.wallet.arkadePubkey,
    sellerPayoutAddress: isMakerSeller ? makerPayoutAddress : takerPayoutAddress,
    buyerPayoutAddress: isMakerSeller ? takerPayoutAddress : makerPayoutAddress,
    arbiterArkadePubkeys,
    timeoutAt,
  });

  const derived = await persistDerived(ctx, trade, agreement);
  const terms = buildTermsEnvelope({
    tradeId: trade.id,
    orderId: order.id,
    from: self,
    arkadePubkey: ctx.wallet.arkadePubkey,
    payoutAddress: makerPayoutAddress,
    parametersHash: derived.parametersHash,
    timeoutAt,
    escrowAddress: derived.address,
    arbiterArkadePubkeys,
  });
  await ctx.nostr.sendDirectMessage(envelope.from, terms);
  const published = await ctx.nostr.publishOrder(orderInputFor(order), 'in-progress');
  await updateOrderStatus(ctx.db, order.id, 'in-progress');
  void published;
  return derived;
}

/** El taker recibe los términos, reconstruye el acuerdo y compara hashes. */
export async function handleTermsEnvelope(
  ctx: TradeContext,
  envelope: TradeEnvelope,
  body: ReturnType<typeof termsBodySchema.parse>
): Promise<DerivedTrade> {
  const self = ctx.wallet.nostr.pubkey;
  const order = await getOrder(ctx.db, envelope.orderId);
  if (!order) throw new Error('Orden desconocida.');
  if (order.makerPubkey === self) throw new Error('Los términos son de la otra parte.');
  if (envelope.from !== order.makerPubkey) {
    throw new Error('Los términos no vienen del maker de la orden.');
  }

  const roles = tradeRoles(order, self);
  const trade = await createTradeRow(
    ctx,
    order,
    roles,
    tradeIdForOrder(order, self),
    'taken'
  );
  const now = nowSeconds();
  const timeoutAt = body.timeoutAt ?? now + ctx.settings.tradeTimeoutSeconds;
  assertTimeoutWindow(timeoutAt, now);

  const isMakerSeller = order.side === 'sell';
  const makerPayoutAddress = assertPayoutAddress(body.payoutAddress);
  const takerPayoutAddress = assertPayoutAddress(
    (isMakerSeller ? trade.buyerPayoutAddress : trade.sellerPayoutAddress) ??
      ctx.address
  );
  const expectedPanel = await activeArbiterPubkeys(ctx);
  if (body.arbiterArkadePubkeys) {
    const proposed = [...body.arbiterArkadePubkeys].sort();
    if (proposed.some((key, index) => key !== expectedPanel[index])) {
      throw new Error(
        'El panel de árbitros propuesto por el maker no coincide con la lista curada activa.'
      );
    }
  }
  const agreement = buildAgreementFor(ctx, {
    order,
    tradeId: trade.id,
    roles,
    sellerArkadePubkey: isMakerSeller ? body.arkadePubkey : ctx.wallet.arkadePubkey,
    buyerArkadePubkey: isMakerSeller ? ctx.wallet.arkadePubkey : body.arkadePubkey,
    sellerPayoutAddress: isMakerSeller ? makerPayoutAddress : takerPayoutAddress,
    buyerPayoutAddress: isMakerSeller ? takerPayoutAddress : makerPayoutAddress,
    arbiterArkadePubkeys: expectedPanel,
    timeoutAt,
  });
  await updateTrade(ctx.db, trade.id, {
    sellerPayoutAddress: agreement.sellerPayoutAddress,
    buyerPayoutAddress: agreement.buyerPayoutAddress,
  });

  const localHash = parametersHash(agreement);
  if (localHash !== body.parametersHash) {
    throw new Error('El hash de parámetros no coincide con el del maker.');
  }
  const derived = deriveEscrow(ctx.client, agreement);
  if (body.escrowAddress) {
    assertSameFingerprint(
      {
        address: derived.address,
        parametersHash: localHash,
        programHash: agreement.programHash,
      },
      {
        address: body.escrowAddress,
        parametersHash: body.parametersHash,
        programHash: agreement.programHash,
      }
    );
  }
  const persisted = await persistDerived(ctx, trade, agreement);
  await ctx.nostr.sendDirectMessage(
    order.makerPubkey,
    buildEscrowDerivedEnvelope({
      tradeId: trade.id,
      orderId: order.id,
      from: self,
      escrowAddress: persisted.address,
      parametersHash: persisted.parametersHash,
      programHash: agreement.programHash,
    })
  );
  return persisted;
}

/**
 * Recibe la confirmación `escrow_derived` de la contraparte y comprueba que
 * ambos derivaron exactamente la misma dirección, parámetros y programa.
 */
export async function handleEscrowDerivedEnvelope(
  ctx: TradeContext,
  envelope: TradeEnvelope,
  body: ReturnType<typeof escrowDerivedBodySchema.parse>
): Promise<TradeRow> {
  const trade = await getTrade(ctx.db, envelope.tradeId);
  if (!trade || trade.orderId !== envelope.orderId) {
    throw new Error('Comercio desconocido.');
  }
  if (
    envelope.from !== trade.satsSellerPubkey &&
    envelope.from !== trade.fiatBuyerPubkey
  ) {
    throw new Error('La confirmación de escrow no viene de una de las partes.');
  }
  const stored = await getAgreement(ctx.db, trade.id);
  if (!stored) {
    throw new Error('El comercio todavía no tiene un acuerdo derivado.');
  }
  assertSameFingerprint(
    {
      address: stored.address,
      parametersHash: stored.parametersHash,
      programHash: stored.agreement.programHash,
    },
    {
      address: body.escrowAddress,
      parametersHash: body.parametersHash,
      programHash: body.programHash,
    }
  );
  return trade;
}

/**
 * Enruta un sobre NIP-17. Devuelve `null` si el mensaje no es de comercio o es
 * una copia del propio usuario. Los errores se propagan sin loguear contenido.
 */
export async function processIncomingEnvelope(
  ctx: TradeContext,
  content: string,
  authorPubkey: string
): Promise<DerivedTrade | TradeRow | null> {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(content);
  } catch {
    return null;
  }
  const envelope = tradeEnvelopeSchema.safeParse(parsedJson);
  if (!envelope.success) return null;
  if (envelope.data.from !== authorPubkey) return null;
  if (envelope.data.from === ctx.wallet.nostr.pubkey) return null;

  switch (envelope.data.body.type) {
    case 'take': {
      const body = takeBodySchema.parse(envelope.data.body);
      return handleTakeEnvelope(ctx, envelope.data, body);
    }
    case 'terms': {
      const body = termsBodySchema.parse(envelope.data.body);
      return handleTermsEnvelope(ctx, envelope.data, body);
    }
    case 'escrow_derived': {
      const body = escrowDerivedBodySchema.parse(envelope.data.body);
      return handleEscrowDerivedEnvelope(ctx, envelope.data, body);
    }
    case 'funded': {
      const body = fundedBodySchema.parse(envelope.data.body);
      return handleFundedEnvelope(ctx, envelope.data, body);
    }
    case 'fiat_sent': {
      const body = fiatSentBodySchema.parse(envelope.data.body);
      return handleFiatSentEnvelope(ctx, envelope.data, body);
    }
    case 'released': {
      const body = releasedBodySchema.parse(envelope.data.body);
      return handleReleasedEnvelope(ctx, envelope.data, body);
    }
    case 'refunded': {
      const body = refundedBodySchema.parse(envelope.data.body);
      return handleRefundedEnvelope(ctx, envelope.data, body);
    }
    case 'chat': {
      const body = chatBodySchema.parse(envelope.data.body);
      const trade = await getTrade(ctx.db, envelope.data.tradeId);
      if (!trade) throw new Error('Comercio desconocido.');
      return handleChatEnvelope(envelope.data, body, trade);
    }
    case 'cancel': {
      const body = cancelBodySchema.parse(envelope.data.body);
      return handleCancelEnvelope(ctx, envelope.data, body);
    }
    default:
      return null;
  }
}
