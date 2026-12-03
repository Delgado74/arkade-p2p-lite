import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { Identity } from '@arkade-os/sdk';
import type { NostrClient } from '../src/lib/nostr/client';
import type { UnlockedWallet } from '../src/lib/identity/wallet';
import type { TradeContext } from '../src/lib/trade/context';
import type { Order, OrderStatus } from '../src/lib/validation/schemas';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import {
  cancelOrder,
  cancelUnfundedTrade,
  handleCancelEnvelope,
} from '../src/lib/trade/abort';
import {
  getOrder,
  getTrade,
  insertTrade,
  upsertOrder,
  type TradeRow,
} from '../src/lib/storage/repositories';
import { escrowProgramHash } from '../src/lib/escrow/provider';
import { cancelBodySchema, tradeEnvelopeSchema } from '../src/lib/validation/schemas';
import { createTestDatabase } from './sqlite';

const hex64 = (char: string): string => char.repeat(64);
const SELLER_NOSTR = hex64('a');
const BUYER_NOSTR = hex64('b');
const STRANGER = hex64('c');
const ORDER_ID = hex64('2').slice(0, 32);
const TRADE_ID = hex64('1').slice(0, 32);
const FUNDING_TXID = hex64('3');

const makeWallet = (pubkey: string): UnlockedWallet => ({
  mnemonic: 'test test test test test test test test test test test junk',
  nostr: { secretKey: new Uint8Array(32), pubkey },
  arkade: { signMessage: async () => new Uint8Array(64) } as unknown as Identity,
  arkadePubkey: bytesToHex(
    secp256k1.getPublicKey(new Uint8Array(32).fill(5), true).slice(1)
  ),
});

type Published = { id: string; status: OrderStatus };

const makeNostr = () => {
  const sent: { to: string; envelope: Record<string, unknown> }[] = [];
  const published: Published[] = [];
  const client = {
    sendDirectMessage: async (to: string, envelope: unknown) => {
      sent.push({ to, envelope: envelope as Record<string, unknown> });
    },
    publishOrder: async (input: { id: string }, status: OrderStatus) => {
      published.push({ id: input.id, status });
      return { id: hex64('f'), status } as never;
    },
  } as unknown as NostrClient;
  return { client, sent, published };
};

const order = (overrides: Partial<Order> = {}): Order => ({
  id: ORDER_ID,
  eventId: hex64('d'),
  makerPubkey: SELLER_NOSTR,
  side: 'sell',
  sats: 10_000,
  fiatAmount: '100.00',
  currency: 'CUP',
  paymentMethod: 'transferencia',
  status: 'pending',
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  createdAt: Math.floor(Date.now() / 1000),
  rawEvent: '{}',
  payoutAddress: null,
  ...overrides,
});

const trade = (overrides: Partial<TradeRow> = {}): TradeRow => ({
  id: TRADE_ID,
  orderId: ORDER_ID,
  satsSellerPubkey: SELLER_NOSTR,
  fiatBuyerPubkey: BUYER_NOSTR,
  sats: 10_000,
  fiatAmount: '100.00',
  currency: 'CUP',
  paymentMethod: 'transferencia',
  status: 'escrow_derived',
  escrowAddress: 'tark1escrow',
  escrowAgreementHash: null,
  contractProgramHash: escrowProgramHash(),
  sellerPayoutAddress: null,
  buyerPayoutAddress: null,
  fundingTxid: null,
  releaseTxid: null,
  cancelTxid: null,
  fundedAt: null,
  fiatSentAt: null,
  releasedAt: null,
  refundedAt: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...overrides,
});

async function setup(overrides: Partial<TradeRow> = {}) {
  const { db } = await createTestDatabase();
  await upsertOrder(db, order({ status: 'in-progress' }));
  await insertTrade(db, trade(overrides));
  return db;
}

const contextFor = (
  db: Awaited<ReturnType<typeof setup>>,
  nostr: NostrClient,
  pubkey: string
): TradeContext => ({
  db,
  client: {} as TradeContext['client'],
  nostr,
  wallet: makeWallet(pubkey),
  address: 'tark1session',
  settings: DEFAULT_SETTINGS,
});

describe('cancelar una oferta sin fondos', () => {
  it('retira del libro una orden pendiente del maker', async () => {
    const { db } = await createTestDatabase();
    await upsertOrder(db, order());
    const nostr = makeNostr();

    await cancelOrder(contextFor(db, nostr.client, SELLER_NOSTR), ORDER_ID);

    expect((await getOrder(db, ORDER_ID))?.status).toBe('canceled');
    expect(nostr.published).toEqual([
      { id: ORDER_ID, status: 'canceled' },
    ]);
  });

  it('rechaza retirar una oferta ajena o ya tomada', async () => {
    const db = await setup();
    const nostr = makeNostr();

    await expect(
      cancelOrder(contextFor(db, nostr.client, BUYER_NOSTR), ORDER_ID)
    ).rejects.toThrow(/creador/);

    const pendingDb = (await createTestDatabase()).db;
    await upsertOrder(pendingDb, order());
    await insertTrade(pendingDb, trade({ status: 'taken' }));
    await expect(
      cancelOrder(contextFor(pendingDb, nostr.client, SELLER_NOSTR), ORDER_ID)
    ).rejects.toThrow(/tomada/);
  });

  it('aborta el comercio sin fondeo y avisa a la contraparte', async () => {
    const db = await setup();
    const nostr = makeNostr();

    // Cualquiera de las partes puede abortar; aquí lo hace el comprador.
    const result = await cancelUnfundedTrade(
      contextFor(db, nostr.client, BUYER_NOSTR),
      TRADE_ID
    );

    expect(result.status).toBe('cancelled');
    expect((await getTrade(db, TRADE_ID))?.status).toBe('cancelled');
    expect((await getOrder(db, ORDER_ID))?.status).toBe('canceled');
    expect(nostr.sent[0].to).toBe(SELLER_NOSTR);
    expect(
      (nostr.sent[0].envelope as { body: { type: string } }).body.type
    ).toBe('cancel');
  });

  it('se niega a cancelar si el escrow ya tiene sats', async () => {
    const db = await setup({
      status: 'funded',
      fundingTxid: FUNDING_TXID,
    });

    await expect(
      cancelUnfundedTrade(contextFor(db, makeNostr().client, SELLER_NOSTR), TRADE_ID)
    ).rejects.toThrow(/timeout/);
    expect((await getTrade(db, TRADE_ID))?.status).toBe('funded');
  });

  it('aplica el aviso de cancelación solo si viene de una parte', async () => {
    const db = await setup();
    const fromStranger = tradeEnvelopeSchema.parse({
      v: 1,
      type: 'trade',
      tradeId: TRADE_ID,
      orderId: ORDER_ID,
      from: STRANGER,
      body: { type: 'cancel', tradeId: TRADE_ID },
    });
    const body = cancelBodySchema.parse({ type: 'cancel', tradeId: TRADE_ID });

    await expect(
      handleCancelEnvelope(
        contextFor(db, makeNostr().client, SELLER_NOSTR),
        fromStranger,
        body
      )
    ).rejects.toThrow(/partes/);

    const fromBuyer = tradeEnvelopeSchema.parse({
      v: 1,
      type: 'trade',
      tradeId: TRADE_ID,
      orderId: ORDER_ID,
      from: BUYER_NOSTR,
      body: { type: 'cancel', tradeId: TRADE_ID },
    });
    const result = await handleCancelEnvelope(
      contextFor(db, makeNostr().client, SELLER_NOSTR),
      fromBuyer,
      body
    );
    expect(result.status).toBe('cancelled');
    expect((await getTrade(db, TRADE_ID))?.status).toBe('cancelled');
  });
});
