import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { DefaultVtxo, type Arkade, type Identity } from '@arkade-os/sdk';
import type { NostrClient } from '../src/lib/nostr/client';
import type { UnlockedWallet } from '../src/lib/identity/wallet';
import type { TradeContext } from '../src/lib/trade/take';
import {
  handleTakeEnvelope,
  handleTermsEnvelope,
  processIncomingEnvelope,
} from '../src/lib/trade/take';
import {
  buildTakeEnvelope,
  buildTermsEnvelope,
  tradeIdForOrder,
} from '../src/lib/trade/roles';
import {
  getAgreement,
  getOrder,
  upsertOrder,
} from '../src/lib/storage/repositories';
import {
  takeBodySchema,
  termsBodySchema,
  type Order,
} from '../src/lib/validation/schemas';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { createTestDatabase } from './sqlite';

const publicKey = (seed: number, compressed = true): Uint8Array =>
  secp256k1.getPublicKey(new Uint8Array(32).fill(seed), compressed);

const xOnly = (seed: number): string =>
  bytesToHex(publicKey(seed, true).slice(1));

const hex64 = (char: string): string => char.repeat(64);

const ESCROW_ADDRESS = `tark1${'q'.repeat(50)}`;
const SERVER_KEY = publicKey(40, true).slice(1);

const arkAddressFor = (seed: number): string =>
  new DefaultVtxo.Script({
    pubKey: publicKey(seed, true).slice(1),
    serverPubKey: SERVER_KEY,
    csvTimelock: { type: 'seconds', value: 2048n },
  })
    .address('tark', SERVER_KEY)
    .encode();

const walletFor = (nostrPubkey: string, arkadePubkey: string): UnlockedWallet => ({
  mnemonic: 'test test test test test test test test test test test junk',
  nostr: { secretKey: new Uint8Array(32), pubkey: nostrPubkey },
  arkade: {} as Identity,
  arkadePubkey,
});

const fakeClient = () =>
  ({
    serverKey: publicKey(40, true).slice(1),
    emulatorKey: publicKey(41, true),
    serverExitDelay: 2048n,
    contract: () => ({ address: ESCROW_ADDRESS }),
  }) as unknown as Arkade;

type SentMessage = { to: string; envelope: Record<string, unknown> };

const fakeNostr = () => {
  const sent: SentMessage[] = [];
  const published: { status: string }[] = [];
  const client = {
    sendDirectMessage: async (to: string, envelope: Record<string, unknown>) => {
      sent.push({ to, envelope });
    },
    publishOrder: async (_input: unknown, status: string) => {
      published.push({ status });
      return {} as never;
    },
  } as unknown as NostrClient;
  return { client, sent, published };
};

const NOW = Math.floor(Date.now() / 1000);

describe('US2 take and terms exchange', () => {
  it('derives the same escrow for maker and taker', async () => {
    const { db } = await createTestDatabase();
    const makerNostr = hex64('a');
    const makerArkade = xOnly(10);
    const takerNostr = hex64('b');
    const takerArkade = xOnly(20);
    const makerAddress = arkAddressFor(60);
    const takerAddress = arkAddressFor(61);

    const order: Order = {
      id: hex64('c').slice(0, 32),
      eventId: hex64('d'),
      makerPubkey: makerNostr,
      side: 'sell',
      sats: 10_000,
      fiatAmount: '100.00',
      currency: 'CUP',
      paymentMethod: 'transferencia',
      status: 'pending',
      expiresAt: NOW + 3600,
      createdAt: NOW,
      rawEvent: '{}',
      payoutAddress: makerAddress,
    };
    await upsertOrder(db, order);

    const makerCtx: TradeContext = {
      db,
      client: fakeClient(),
      nostr: fakeNostr().client,
      wallet: walletFor(makerNostr, makerArkade),
      address: makerAddress,
      settings: DEFAULT_SETTINGS,
    };
    const makerNostrClient = fakeNostr();
    makerCtx.nostr = makerNostrClient.client;

    const tradeId = tradeIdForOrder(order, takerNostr);
    const take = buildTakeEnvelope({
      tradeId,
      orderId: order.id,
      from: takerNostr,
      arkadePubkey: takerArkade,
      payoutAddress: takerAddress,
      timeoutAt: NOW + 1800,
    });
    const takeResult = await handleTakeEnvelope(
      makerCtx,
      take,
      takeBodySchema.parse(take.body)
    );

    expect(takeResult.agreement.satsSellerNostrPubkey).toBe(makerNostr);
    expect(takeResult.agreement.fiatBuyerNostrPubkey).toBe(takerNostr);
    expect(takeResult.agreement.satsSellerArkadePubkey).toBe(makerArkade);
    expect(takeResult.agreement.fiatBuyerArkadePubkey).toBe(takerArkade);
    expect(takeResult.address).toBe(ESCROW_ADDRESS);
    expect(makerNostrClient.sent).toHaveLength(1);
    expect(makerNostrClient.sent[0].to).toBe(takerNostr);
    expect(makerNostrClient.published).toEqual([{ status: 'in-progress' }]);
    expect((await getOrder(db, order.id))?.status).toBe('in-progress');

    const terms = makerNostrClient.sent[0].envelope as unknown as Parameters<
      typeof handleTermsEnvelope
    >[1];
    const takerNostrClient = fakeNostr();
    const takerCtx: TradeContext = {
      db,
      client: fakeClient(),
      nostr: takerNostrClient.client,
      wallet: walletFor(takerNostr, takerArkade),
      address: takerAddress,
      settings: DEFAULT_SETTINGS,
    };
    const termsResult = await handleTermsEnvelope(
      takerCtx,
      terms,
      termsBodySchema.parse(terms.body)
    );

    expect(termsResult.address).toBe(takeResult.address);
    expect(termsResult.parametersHash).toBe(takeResult.parametersHash);
    const stored = await getAgreement(db, tradeId);
    expect(stored?.address).toBe(ESCROW_ADDRESS);
    expect(stored?.parametersHash).toBe(takeResult.parametersHash);
  });

  it('rejects terms with a different parameters hash', async () => {
    const { db } = await createTestDatabase();
    const makerNostr = hex64('e');
    const takerNostr = hex64('f');
    const order: Order = {
      id: hex64('1').slice(0, 32),
      eventId: hex64('2'),
      makerPubkey: makerNostr,
      side: 'buy',
      sats: 5_000,
      fiatAmount: '25.00',
      currency: 'USD',
      paymentMethod: 'efectivo',
      status: 'pending',
      expiresAt: NOW + 3600,
      createdAt: NOW,
      rawEvent: '{}',
    };
    await upsertOrder(db, order);

    const takerCtx: TradeContext = {
      db,
      client: fakeClient(),
      nostr: fakeNostr().client,
      wallet: walletFor(takerNostr, xOnly(30)),
      address: arkAddressFor(62),
      settings: DEFAULT_SETTINGS,
    };
    const terms = buildTermsEnvelope({
      tradeId: tradeIdForOrder(order, takerNostr),
      orderId: order.id,
      from: makerNostr,
      arkadePubkey: xOnly(31),
      payoutAddress: arkAddressFor(63),
      parametersHash: hex64('9'),
      timeoutAt: NOW + 1800,
    });
    await expect(
      handleTermsEnvelope(takerCtx, terms, termsBodySchema.parse(terms.body))
    ).rejects.toThrow(/parámetros/);
  });

  it('ignores copies authored by the user and malformed envelopes', async () => {
    const { db } = await createTestDatabase();
    const self = hex64('3');
    const ctx: TradeContext = {
      db,
      client: fakeClient(),
      nostr: fakeNostr().client,
      wallet: walletFor(self, xOnly(50)),
      address: `tark1${'w'.repeat(50)}`,
      settings: DEFAULT_SETTINGS,
    };
    const take = buildTakeEnvelope({
      tradeId: hex64('4').slice(0, 32),
      orderId: hex64('5').slice(0, 32),
      from: hex64('6'),
      arkadePubkey: xOnly(51),
      payoutAddress: `tark1${'x'.repeat(50)}`,
    });
    await expect(
      processIncomingEnvelope(ctx, JSON.stringify(take), self)
    ).resolves.toBeNull();
    await expect(
      processIncomingEnvelope(ctx, 'not-json', hex64('7'))
    ).resolves.toBeNull();
  });
});
