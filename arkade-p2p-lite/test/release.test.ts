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
  releaseMessageHash,
  type EscrowAgreement,
} from '../src/lib/escrow/agreement';
import { DEMO_PANEL } from '../src/constants/arbiters';
import { escrowProgramHash } from '../src/lib/escrow/provider';
import { assertOperatorMatches } from '../src/lib/escrow/derive';
import {
  verifyFunding,
  readEscrowOutputs,
  selectExactOutput,
} from '../src/lib/escrow/verifyFunding';
import {
  checkFunding,
  handleFundedEnvelope,
  MIN_FUNDING_MARGIN_SECONDS,
} from '../src/lib/escrow/fund';
import {
  attestRelease,
  handleReleasedEnvelope,
  releaseDigest,
  releaseEscrow,
} from '../src/lib/escrow/release';
import {
  handleFiatSentEnvelope,
  markFiatSent,
} from '../src/lib/trade/fiatSent';
import {
  getTrade,
  insertTrade,
  saveAgreement,
  type TradeRow,
} from '../src/lib/storage/repositories';
import {
  fundedBodySchema,
  releasedBodySchema,
  tradeEnvelopeSchema,
} from '../src/lib/validation/schemas';
import { NETWORK } from '../src/constants/network';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { createTestDatabase } from './sqlite';

const publicKey = (seed: number): Uint8Array =>
  secp256k1.getPublicKey(new Uint8Array(32).fill(seed), true).slice(1);

const hex64 = (char: string): string => char.repeat(64);
const SIGNATURE = new Uint8Array(64).fill(7);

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
const RELEASE_TXID = hex64('4');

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
    timeoutAt: NOW + 1800,
    operatorUrl: NETWORK.operatorUrl,
    emulatorUrl: NETWORK.emulatorUrl,
    operatorExitDelay: 2048,
    operatorServerKey: bytesToHex(serverKey),
    emulatorKey: bytesToHex(emulatorKey),
    ...overrides,
  });

const coin = (value: number, txid = FUNDING_TXID): VirtualCoin =>
  ({
    txid,
    vout: 0,
    value,
    script: '00',
    createdAt: new Date(),
    isUnrolled: false,
  }) as VirtualCoin;

const makeClient = (utxos: VirtualCoin[]) =>
  ({
    serverKey: serverKey,
    emulatorKey,
    contract: () => ({
      address: SELLER_ADDRESS,
      getUtxos: async () => utxos,
      functions: {
        complete: () => ({
          from: () => ({
            to: () => ({
              send: async () => ({ txid: RELEASE_TXID }),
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
  arkade: {
    signMessage: async () => SIGNATURE,
  } as unknown as Identity,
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
  status: 'escrow_derived',
  escrowAddress: SELLER_ADDRESS,
  escrowAgreementHash: null,
  contractProgramHash: escrowProgramHash(),
  sellerPayoutAddress: SELLER_ADDRESS,
  buyerPayoutAddress: BUYER_ADDRESS,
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
  arkadeWallet?: { send: () => Promise<string> };
}): TradeContext => ({
  db: input.db,
  client: input.client,
  nostr: input.nostr,
  wallet: input.wallet,
  address: SELLER_ADDRESS,
  settings: DEFAULT_SETTINGS,
  arkadeWallet: input.arkadeWallet as TradeContext['arkadeWallet'],
});

describe('US3 funding and release', () => {
  it('selects only the exact escrow amount', async () => {
    const { agreement } = await setup();
    const client = makeClient([coin(SATS - 1)]);
    await expect(verifyFunding(client, agreement)).rejects.toThrow(/10.000|10000/);

    const exact = makeClient([coin(SATS)]);
    await expect(verifyFunding(exact, agreement)).resolves.toMatchObject({
      txid: FUNDING_TXID,
      value: SATS,
    });
    expect(selectExactOutput([coin(SATS - 1)], SATS)).toBeNull();
    await expect(readEscrowOutputs(exact, agreement)).resolves.toHaveLength(1);
  });

  it('rejects a session connected to another operator', async () => {
    const { agreement } = await setup();
    const wrong = {
      ...makeClient([]),
      serverKey: publicKey(99),
    } as unknown as Arkade;
    expect(() => assertOperatorMatches(wrong, agreement)).toThrow(/operador/);
    expect(() => assertOperatorMatches(makeClient([]), agreement)).not.toThrow();
  });

  it('derives the release digest and signs it with the seller identity', async () => {
    const { db, agreement } = await setup({ status: 'funded' });
    expect(Buffer.from(releaseDigest(agreement)).toString('hex')).toBe(
      releaseMessageHash(TRADE_ID)
    );
    const wallet = makeWallet(SELLER_NOSTR, SELLER_ARKADE);
    const attestation = await attestRelease(
      contextFor({
        db,
        client: makeClient([coin(SATS)]),
        nostr: makeNostr().client,
        wallet,
      }),
      agreement
    );
    expect(attestation.message).toEqual(releaseDigest(agreement));
    expect(attestation.signature).toEqual(SIGNATURE);
  });

  it('lets either party confirm external funding, but only after derivation', async () => {
    const { db, agreement } = await setup();
    const buyerCtx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: makerClient(),
      wallet: makeWallet(BUYER_NOSTR, BUYER_ARKADE),
    });
    // El comprador también ve el índice; no necesita el DM del vendedor.
    const buyerResult = await checkFunding(buyerCtx, TRADE_ID);
    expect(buyerResult.trade.status).toBe('funded');

    const outsider = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: makeNostr().client,
      wallet: makeWallet(hex64('c'), bytesToHex(publicKey(30))),
    });
    await expect(checkFunding(outsider, TRADE_ID)).rejects.toThrow(/participas/);

    const early = await setup({ status: 'created' });
    const notDerived = contextFor({
      db: early.db,
      client: makeClient([coin(SATS)]),
      nostr: makerClient(),
      wallet: makeWallet(SELLER_NOSTR, SELLER_ARKADE),
    });
    await expect(checkFunding(notDerived, TRADE_ID)).rejects.toThrow(/transición/i);
    expect(agreement.sats).toBe(SATS);
  });

  it('rejects funding when the timeout has no margin', async () => {
    const { db } = await setup();
    const agreement = makeAgreement({
      timeoutAt: NOW + MIN_FUNDING_MARGIN_SECONDS - 5,
    });
    await saveAgreement(
      db,
      TRADE_ID,
      agreement,
      canonicalAgreementJson(agreement),
      parametersHash(agreement),
      { seller: '11'.repeat(32), buyer: '22'.repeat(32) },
      SELLER_ADDRESS
    );
    const ctx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: makeNostr().client,
      wallet: makeWallet(SELLER_NOSTR, SELLER_ARKADE),
    });
    await expect(checkFunding(ctx, TRADE_ID)).rejects.toThrow(/timeout/);
  });

  it('confirms the external output and notifies the buyer idempotently', async () => {
    const { db } = await setup();
    const nostr = makeNostr();
    const ctx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: nostr.client,
      wallet: makeWallet(SELLER_NOSTR, SELLER_ARKADE),
    });

    const result = await checkFunding(ctx, TRADE_ID);
    expect(result.fundingTxid).toBe(FUNDING_TXID);
    expect((await getTrade(db, TRADE_ID))?.status).toBe('funded');
    expect(nostr.sent[0].to).toBe(BUYER_NOSTR);

    await checkFunding(ctx, TRADE_ID);
    expect(nostr.sent).toHaveLength(2);
  });

  it('rejects a funding notice from anyone but the seller', async () => {
    const { db } = await setup();
    const ctx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: makeNostr().client,
      wallet: makeWallet(BUYER_NOSTR, BUYER_ARKADE),
    });
    const envelope = tradeEnvelopeSchema.parse({
      v: 1,
      type: 'trade',
      tradeId: TRADE_ID,
      orderId: ORDER_ID,
      from: BUYER_NOSTR,
      body: {
        type: 'funded',
        tradeId: TRADE_ID,
        escrowAddress: SELLER_ADDRESS,
        sats: SATS,
        fundingTxid: FUNDING_TXID,
      },
    });
    await expect(
      handleFundedEnvelope(ctx, envelope, fundedBodySchema.parse(envelope.body))
    ).rejects.toThrow(/vendedor/);
  });

  it('lets only the buyer announce the fiat payment', async () => {
    const { db } = await setup({ status: 'funded' });
    const sellerCtx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: makeNostr().client,
      wallet: makeWallet(SELLER_NOSTR, SELLER_ARKADE),
    });
    await expect(markFiatSent(sellerCtx, TRADE_ID)).rejects.toThrow(/comprador/);

    const nostr = makeNostr();
    const buyerCtx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: nostr.client,
      wallet: makeWallet(BUYER_NOSTR, BUYER_ARKADE),
    });
    const trade = await markFiatSent(buyerCtx, TRADE_ID);
    expect(trade.status).toBe('fiat_sent');
    expect(nostr.sent[0].to).toBe(SELLER_NOSTR);
    expect((await getTrade(db, TRADE_ID))?.status).toBe('fiat_sent');
  });

  it('releases the escrow to the buyer and records the txid', async () => {
    const { db } = await setup({ status: 'fiat_sent' });
    const nostr = makeNostr();
    const ctx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: nostr.client,
      wallet: makeWallet(SELLER_NOSTR, SELLER_ARKADE),
    });

    const trade = await releaseEscrow(ctx, TRADE_ID);
    expect(trade.status).toBe('released');
    expect(trade.releaseTxid).toBe(RELEASE_TXID);
    expect(nostr.sent[0].to).toBe(BUYER_NOSTR);
    expect((await getTrade(db, TRADE_ID))?.releaseTxid).toBe(RELEASE_TXID);

    const again = await releaseEscrow(ctx, TRADE_ID);
    expect(again.releaseTxid).toBe(RELEASE_TXID);
  });

  it('rejects release by the buyer or in a non-releasable state', async () => {
    const { db } = await setup({ status: 'funded' });
    const buyerCtx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: makeNostr().client,
      wallet: makeWallet(BUYER_NOSTR, BUYER_ARKADE),
    });
    await expect(releaseEscrow(buyerCtx, TRADE_ID)).rejects.toThrow(/vendedor/);

    const early = await setup({ status: 'escrow_derived' });
    const sellerCtx = contextFor({
      db: early.db,
      client: makeClient([coin(SATS)]),
      nostr: makeNostr().client,
      wallet: makeWallet(SELLER_NOSTR, SELLER_ARKADE),
    });
    await expect(releaseEscrow(sellerCtx, TRADE_ID)).rejects.toThrow(
      /transición/i
    );
  });

  it('applies a release notice once and ignores a foreign author', async () => {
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
        type: 'released',
        tradeId: TRADE_ID,
        releaseTxid: RELEASE_TXID,
        escrowAddress: SELLER_ADDRESS,
      },
    });
    // Si el escrow todavía tiene la salida sin gastar, el aviso se rechaza.
    await expect(
      handleReleasedEnvelope(
        unspentCtx,
        envelope,
        releasedBodySchema.parse(envelope.body)
      )
    ).rejects.toThrow(/sin gastar/);

    const released = await handleReleasedEnvelope(
      ctx,
      envelope,
      releasedBodySchema.parse(envelope.body)
    );
    expect(released.status).toBe('released');
    const again = await handleReleasedEnvelope(
      ctx,
      envelope,
      releasedBodySchema.parse(envelope.body)
    );
    expect(again.status).toBe('released');

    const foreign = tradeEnvelopeSchema.parse({
      ...envelope,
      from: BUYER_NOSTR,
    });
    await expect(
      handleReleasedEnvelope(
        ctx,
        foreign,
        releasedBodySchema.parse(foreign.body)
      )
    ).rejects.toThrow(/vendedor/);
  });

  it('applies a fiat notice only from the buyer', async () => {
    const { db } = await setup({ status: 'funded' });
    const ctx = contextFor({
      db,
      client: makeClient([coin(SATS)]),
      nostr: makeNostr().client,
      wallet: makeWallet(SELLER_NOSTR, SELLER_ARKADE),
    });
    const envelope = tradeEnvelopeSchema.parse({
      v: 1,
      type: 'trade',
      tradeId: TRADE_ID,
      orderId: ORDER_ID,
      from: SELLER_NOSTR,
      body: {
        type: 'fiat_sent',
        tradeId: TRADE_ID,
        fiatAmount: '100.00',
        currency: 'CUP',
        paymentMethod: 'transferencia',
      },
    });
    await expect(
      handleFiatSentEnvelope(
        ctx,
        envelope,
        envelope.body as never
      )
    ).rejects.toThrow(/comprador/);
  });
});

// Evita cerrar sobre un cliente inexistente en la prueba del vendedor.
function makerClient(): NostrClient {
  return makeNostr().client;
}
