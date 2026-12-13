import { DefaultVtxo } from '@arkade-os/sdk';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { Arkade, Identity, VirtualCoin } from '@arkade-os/sdk';
import type { NostrClient } from '../src/lib/nostr/client';
import type { UnlockedWallet } from '../src/lib/identity/wallet';
import type { TradeContext } from '../src/lib/trade/context';
import {
  buildAgreement,
  canonicalAgreementJson,
  parametersHash,
  type EscrowAgreement,
} from '../src/lib/escrow/agreement';
import { DEMO_PANEL } from '../src/constants/arbiters';
import { escrowProgramHash } from '../src/lib/escrow/provider';
import {
  CANCEL_TIME_MARGIN_SECONDS,
  cancelEligibleAt,
  isCancelEligible,
  remainingSeconds,
  timeoutView,
} from '../src/lib/escrow/locktime';
import { cancelEscrow, handleRefundedEnvelope } from '../src/lib/escrow/cancel';
import {
  assertCancelEligible,
  assertNotTerminal,
  ensureTransition,
} from '../src/lib/trade/transitions';
import {
  getTrade,
  insertTrade,
  saveAgreement,
  type TradeRow,
} from '../src/lib/storage/repositories';
import {
  refundedBodySchema,
  tradeEnvelopeSchema,
} from '../src/lib/validation/schemas';
import { NETWORK } from '../src/constants/network';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { createTestDatabase } from './sqlite';

const publicKey = (seed: number): Uint8Array =>
  secp256k1.getPublicKey(new Uint8Array(32).fill(seed), true).slice(1);

const hex64 = (char: string): string => char.repeat(64);
const serverKey = publicKey(40);
const emulatorKey = publicKey(41);

const addressFor = (seed: number): string =>
  new DefaultVtxo.Script({
    pubKey: publicKey(seed),
    serverPubKey: serverKey,
    csvTimelock: { type: 'seconds', value: 2048n },
  })
    .address('tark', serverKey)
    .encode();

const SELLER_NOSTR = hex64('a');
const BUYER_NOSTR = hex64('b');
const SELLER_ARKADE = bytesToHex(publicKey(10));
const BUYER_ARKADE = bytesToHex(publicKey(20));
const SELLER_ADDRESS = addressFor(10);
const BUYER_ADDRESS = addressFor(20);
const NOW = Math.floor(Date.now() / 1000);
const SATS = 10_000;
const TRADE_ID = hex64('1').slice(0, 32);
const ORDER_ID = hex64('2').slice(0, 32);
const FUNDING_TXID = hex64('3');
const CANCEL_TXID = hex64('5');

const makeAgreement = (
  overrides: Partial<Parameters<typeof buildAgreement>[0]> = {}
): EscrowAgreement =>
  buildAgreement({
    tradeId: TRADE_ID,
    orderId: ORDER_ID,
    programHash: escrowProgramHash(),
    satsSellerNostrPubkey: SELLER_NOSTR,
    fiatBuyerNostrPubkey: BUYER_NOSTR,
    satsSellerArkadePubkey: SELLER_ARKADE,
    fiatBuyerArkadePubkey: BUYER_ARKADE,
    releaseAuthorityPubkey: SELLER_ARKADE,
    arbiterArkadePubkeys: [...DEMO_PANEL.arbiterArkadePubkeys],
    sellerPayoutAddress: SELLER_ADDRESS,
    buyerPayoutAddress: BUYER_ADDRESS,
    sats: SATS,
    timeoutAt: NOW - 600,
    operatorUrl: NETWORK.operatorUrl,
    emulatorUrl: NETWORK.emulatorUrl,
    operatorExitDelay: 2048,
    operatorServerKey: bytesToHex(serverKey),
    emulatorKey: bytesToHex(emulatorKey),
    ...overrides,
  });

const coin = (value: number): VirtualCoin =>
  ({
    txid: FUNDING_TXID,
    vout: 0,
    value,
    script: '00',
    createdAt: new Date(),
    isUnrolled: false,
  }) as VirtualCoin;

const makeClient = (utxos: VirtualCoin[]) =>
  ({
    serverKey,
    emulatorKey,
    contract: () => ({
      address: SELLER_ADDRESS,
      getUtxos: async () => utxos,
      functions: {
        cancel: () => ({
          from: () => ({
            to: () => ({
              send: async () => ({ txid: CANCEL_TXID }),
            }),
          }),
        }),
      },
    }),
  }) as unknown as Arkade;

type Sent = { to: string; envelope: Record<string, unknown> };

const makeNostr = () => {
  const sent: Sent[] = [];
  const client = {
    sendDirectMessage: async (to: string, envelope: unknown) => {
      sent.push({ to, envelope: envelope as Record<string, unknown> });
    },
  } as unknown as NostrClient;
  return { client, sent };
};

const makeWallet = (nostrPubkey: string, arkadePubkey: string): UnlockedWallet => ({
  mnemonic: 'test test test test test test test test test test test junk',
  nostr: { secretKey: new Uint8Array(32), pubkey: nostrPubkey },
  arkade: {} as Identity,
  arkadePubkey,
});

const tradeRow = (overrides: Partial<TradeRow> = {}): TradeRow => ({
  id: TRADE_ID,
  orderId: ORDER_ID,
  satsSellerPubkey: SELLER_NOSTR,
  fiatBuyerPubkey: BUYER_NOSTR,
  sats: SATS,
  fiatAmount: '100.00',
  currency: 'CUP',
  paymentMethod: 'transferencia',
  status: 'funded',
  escrowAddress: SELLER_ADDRESS,
  escrowAgreementHash: null,
  contractProgramHash: escrowProgramHash(),
  sellerPayoutAddress: SELLER_ADDRESS,
  buyerPayoutAddress: BUYER_ADDRESS,
  fundingTxid: FUNDING_TXID,
  releaseTxid: null,
  cancelTxid: null,
  fundedAt: new Date().toISOString(),
  fiatSentAt: null,
  releasedAt: null,
  refundedAt: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...overrides,
});

async function setup(overrides: Partial<TradeRow> = {}) {
  const { db } = await createTestDatabase();
  const agreement = makeAgreement();
  await insertTrade(db, tradeRow(overrides));
  await saveAgreement(
    db,
    TRADE_ID,
    agreement,
    canonicalAgreementJson(agreement),
    parametersHash(agreement),
    { seller: '11'.repeat(32), buyer: '22'.repeat(32) },
    SELLER_ADDRESS
  );
  return { db, agreement };
}

const contextFor = (input: {
  db: Awaited<ReturnType<typeof setup>>['db'];
  client: Arkade;
  nostr: NostrClient;
  wallet: UnlockedWallet;
}): TradeContext => ({
  db: input.db,
  client: input.client,
  nostr: input.nostr,
  wallet: input.wallet,
  address: SELLER_ADDRESS,
  settings: DEFAULT_SETTINGS,
});

describe('US4 timeout and cancel', () => {
  it('computes the timeout boundary with the operator margin', () => {
    const timeoutAt = NOW;
    expect(remainingSeconds(timeoutAt, NOW - 10)).toBe(10);
    expect(remainingSeconds(timeoutAt, NOW + 10)).toBe(0);
    expect(isCancelEligible(timeoutAt, NOW + CANCEL_TIME_MARGIN_SECONDS - 1)).toBe(
      false
    );
    expect(isCancelEligible(timeoutAt, cancelEligibleAt(timeoutAt))).toBe(true);
    expect(timeoutView(timeoutAt, NOW - 10).state).toBe('waiting');
    expect(timeoutView(timeoutAt, NOW + 5).state).toBe('expired');
    expect(
      timeoutView(timeoutAt, NOW + CANCEL_TIME_MARGIN_SECONDS).state
    ).toBe('eligible');
  });

  it('rejects cancel before the margin and accepts it after', () => {
    expect(() => assertCancelEligible(NOW, NOW)).toThrow(/Todavía/);
    expect(() =>
      assertCancelEligible(NOW, NOW + CANCEL_TIME_MARGIN_SECONDS)
    ).not.toThrow();
  });

  it('treats same-state transitions as idempotent and blocks terminal jumps', () => {
    expect(ensureTransition('funded', 'funded')).toBe('noop');
    expect(ensureTransition('funded', 'refunded')).toBe('applied');
    expect(() => ensureTransition('released', 'refunded')).toThrow(/Transición/);
    expect(() => assertNotTerminal('released', 'cancelar')).toThrow(/terminó/);
    expect(() => assertNotTerminal('funded', 'cancelar')).not.toThrow();
  });

  it('only the seller can cancel, and only after the timeout', async () => {
    const { db } = await setup();
    const buyerCtx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: makeNostr().client,
      wallet: makeWallet(BUYER_NOSTR, BUYER_ARKADE),
    });
    await expect(cancelEscrow(buyerCtx, TRADE_ID)).rejects.toThrow(/vendedor/);

    const future = await setup({ status: 'funded' });
    const futureAgreement = makeAgreement({ timeoutAt: NOW + 600 });
    await saveAgreement(
      future.db,
      TRADE_ID,
      futureAgreement,
      canonicalAgreementJson(futureAgreement),
      parametersHash(futureAgreement),
      { seller: '11'.repeat(32), buyer: '22'.repeat(32) },
      SELLER_ADDRESS
    );
    const sellerCtx = contextFor({
      db: future.db,
      client: makeClient([coin(SATS)]),
      nostr: makeNostr().client,
      wallet: makeWallet(SELLER_NOSTR, SELLER_ARKADE),
    });
    await expect(cancelEscrow(sellerCtx, TRADE_ID)).rejects.toThrow(/cancelar/);
  });

  it('refuses to cancel an unfunded escrow', async () => {
    const { db } = await setup({ status: 'escrow_derived', fundingTxid: null });
    const ctx = contextFor({
      db,
      client: makeClient([]),
      nostr: makeNostr().client,
      wallet: makeWallet(SELLER_NOSTR, SELLER_ARKADE),
    });
    await expect(cancelEscrow(ctx, TRADE_ID)).rejects.toThrow(/fondeado/);
  });

  it('cancels the escrow, refunds the seller, and notifies the buyer', async () => {
    const { db } = await setup();
    const nostr = makeNostr();
    const ctx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: nostr.client,
      wallet: makeWallet(SELLER_NOSTR, SELLER_ARKADE),
    });

    const trade = await cancelEscrow(ctx, TRADE_ID);
    expect(trade.status).toBe('refunded');
    expect(trade.cancelTxid).toBe(CANCEL_TXID);
    expect(nostr.sent[0].to).toBe(BUYER_NOSTR);
    expect((await getTrade(db, TRADE_ID))?.status).toBe('refunded');

    const again = await cancelEscrow(ctx, TRADE_ID);
    expect(again.cancelTxid).toBe(CANCEL_TXID);
  });

  it('does not cancel a released trade', async () => {
    const { db } = await setup({ status: 'released' });
    const ctx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: makeNostr().client,
      wallet: makeWallet(SELLER_NOSTR, SELLER_ARKADE),
    });
    await expect(cancelEscrow(ctx, TRADE_ID)).rejects.toThrow(/Transición/);
  });

  it('applies a refund notice once and rejects a foreign author', async () => {
    const { db } = await setup({ status: 'fiat_sent' });
    const unspentCtx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: makeNostr().client,
      wallet: makeWallet(BUYER_NOSTR, BUYER_ARKADE),
    });
    const ctx = contextFor({
      db,
      client: makeClient([]),
      nostr: makeNostr().client,
      wallet: makeWallet(BUYER_NOSTR, BUYER_ARKADE),
    });
    const envelope = tradeEnvelopeSchema.parse({
      v: 1,
      type: 'trade',
      tradeId: TRADE_ID,
      orderId: ORDER_ID,
      from: SELLER_NOSTR,
      body: {
        type: 'refunded',
        tradeId: TRADE_ID,
        cancelTxid: CANCEL_TXID,
        escrowAddress: SELLER_ADDRESS,
      },
    });
    // Si el escrow todavía tiene la salida sin gastar, el aviso se rechaza.
    await expect(
      handleRefundedEnvelope(
        unspentCtx,
        envelope,
        refundedBodySchema.parse(envelope.body)
      )
    ).rejects.toThrow(/sin gastar/);

    const refunded = await handleRefundedEnvelope(
      ctx,
      envelope,
      refundedBodySchema.parse(envelope.body)
    );
    expect(refunded.status).toBe('refunded');
    const again = await handleRefundedEnvelope(
      ctx,
      envelope,
      refundedBodySchema.parse(envelope.body)
    );
    expect(again.status).toBe('refunded');

    const foreign = tradeEnvelopeSchema.parse({
      ...envelope,
      from: BUYER_NOSTR,
    });
    await expect(
      handleRefundedEnvelope(
        ctx,
        foreign,
        refundedBodySchema.parse(foreign.body)
      )
    ).rejects.toThrow(/vendedor/);
  });
});
