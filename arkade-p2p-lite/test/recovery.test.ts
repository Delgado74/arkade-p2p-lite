import { DefaultVtxo } from '@arkade-os/sdk';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { Arkade, Identity, VirtualCoin } from '@arkade-os/sdk';
import type { Event } from 'nostr-tools';
import type { NostrClient } from '../src/lib/nostr/client';
import type { UnlockedWallet } from '../src/lib/identity/wallet';
import type { TradeContext } from '../src/lib/trade/context';
import {
  buildAgreement,
  canonicalAgreementJson,
  parametersHash,
} from '../src/lib/escrow/agreement';
import { DEMO_PANEL } from '../src/constants/arbiters';
import { escrowProgramHash } from '../src/lib/escrow/provider';
import {
  MAX_OUTBOX_ATTEMPTS,
  flushOutbox,
  nextAttemptAt,
  persistSignedEvent,
} from '../src/lib/nostr/outbox';
import { applyIncomingEvent } from '../src/lib/trade/events';
import { reconcileTrades } from '../src/lib/trade/recovery';
import { getTrade, insertTrade, saveAgreement, type TradeRow } from '../src/lib/storage/repositories';
import { hasProcessedEvent } from '../src/lib/storage/repositories';
import { NETWORK } from '../src/constants/network';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { createTestDatabase } from './sqlite';

const publicKey = (seed: number): Uint8Array =>
  secp256k1.getPublicKey(new Uint8Array(32).fill(seed), true).slice(1);

const hex64 = (char: string): string => char.repeat(64);
const serverKey = publicKey(40);
const emulatorKey = publicKey(41);
const SELLER_NOSTR = hex64('a');
const BUYER_NOSTR = hex64('b');
const SELLER_ARKADE = bytesToHex(publicKey(10));
const BUYER_ARKADE = bytesToHex(publicKey(20));
const NOW = Math.floor(Date.now() / 1000);
const SATS = 10_000;
const TRADE_ID = hex64('1').slice(0, 32);
const ORDER_ID = hex64('2').slice(0, 32);
const FUNDING_TXID = hex64('3');

const addressFor = (seed: number): string =>
  new DefaultVtxo.Script({
    pubKey: publicKey(seed),
    serverPubKey: serverKey,
    csvTimelock: { type: 'seconds', value: 2048n },
  })
    .address('tark', serverKey)
    .encode();

const SELLER_ADDRESS = addressFor(10);
const BUYER_ADDRESS = addressFor(20);

const agreement = buildAgreement({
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

const makeClient = (utxos: VirtualCoin[], address = SELLER_ADDRESS) =>
  ({
    serverKey,
    emulatorKey,
    contract: () => ({ address, getUtxos: async () => utxos }),
  }) as unknown as Arkade;

const makeNostr = () =>
  ({ sendDirectMessage: async () => undefined }) as unknown as NostrClient;

const makeWallet = (): UnlockedWallet => ({
  mnemonic: 'test test test test test test test test test test test junk',
  nostr: { secretKey: new Uint8Array(32), pubkey: SELLER_NOSTR },
  arkade: {} as Identity,
  arkadePubkey: SELLER_ARKADE,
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
  return db;
}

const contextFor = (db: Awaited<ReturnType<typeof setup>>, client: Arkade) =>
  ({
    db,
    client,
    nostr: makeNostr(),
    wallet: makeWallet(),
    address: SELLER_ADDRESS,
    settings: DEFAULT_SETTINGS,
  }) as TradeContext;

const signedEvent = (id: string): Event => ({
  id,
  pubkey: SELLER_NOSTR,
  created_at: NOW,
  kind: 14,
  tags: [],
  content: '{}',
  sig: '00'.repeat(64),
});

describe('US5 recovery, idempotency, and outbox', () => {
  it('applies an event once and ignores replays', async () => {
    const db = await setup();
    const ctx = contextFor(db, makeClient([coin(SATS)]));
    const event = {
      id: hex64('9'),
      pubkey: BUYER_NOSTR,
      created_at: NOW,
      kind: 14,
      content: '{}',
    };
    await expect(applyIncomingEvent(ctx, event)).resolves.toBe('ignored');
    await expect(hasProcessedEvent(db, event.id)).resolves.toBe(true);
    await expect(applyIncomingEvent(ctx, event)).resolves.toBe('duplicate');
  });

  it('does not mark a failing event as processed', async () => {
    const db = await setup({ status: 'taken' });
    const ctx = contextFor(db, makeClient([]));
    const event = {
      id: hex64('8'),
      pubkey: BUYER_NOSTR,
      created_at: NOW,
      kind: 14,
      content: JSON.stringify({
        v: 1,
        type: 'trade',
        tradeId: TRADE_ID,
        orderId: ORDER_ID,
        from: BUYER_NOSTR,
        body: { type: 'terms', tradeId: TRADE_ID },
      }),
    };
    await expect(applyIncomingEvent(ctx, event)).rejects.toThrow();
    await expect(hasProcessedEvent(db, event.id)).resolves.toBe(false);
  });

  it('persists an undelivered event and retries it with backoff', async () => {
    const db = await setup();
    const event = signedEvent(hex64('7'));
    await persistSignedEvent(db, event);

    const failing = {
      publishSigned: jest.fn(async () => {
        throw new Error('relay caído');
      }),
    };
    const first = await flushOutbox({ db, nostr: failing });
    expect(first.retrying).toBe(1);
    const row = await db.getFirstAsync<{ status: string; attempts: number }>(
      'SELECT status, attempts FROM outbox WHERE event_id = ?',
      [event.id]
    );
    expect(row).toEqual({ status: 'pending', attempts: 1 });

    await db.runAsync(
      'UPDATE outbox SET next_attempt_at = ? WHERE event_id = ?',
      [new Date(Date.now() - 1000).toISOString(), event.id]
    );
    const succeeding = { publishSigned: jest.fn(async () => undefined) };
    const second = await flushOutbox({ db, nostr: succeeding });
    expect(second.sent).toBe(1);
    expect(succeeding.publishSigned).toHaveBeenCalledTimes(1);
  });

  it('gives up after the maximum number of attempts', async () => {
    const db = await setup();
    const event = signedEvent(hex64('6'));
    await persistSignedEvent(db, event);
    await db.runAsync(
      "UPDATE outbox SET attempts = ?, next_attempt_at = ? WHERE event_id = ?",
      [
        MAX_OUTBOX_ATTEMPTS - 1,
        new Date(Date.now() - 1000).toISOString(),
        event.id,
      ]
    );
    const failing = {
      publishSigned: jest.fn(async () => {
        throw new Error('relay caído');
      }),
    };
    const result = await flushOutbox({ db, nostr: failing });
    expect(result.failed).toBe(1);
    const row = await db.getFirstAsync<{ status: string; attempts: number }>(
      'SELECT status, attempts FROM outbox WHERE event_id = ?',
      [event.id]
    );
    expect(row).toEqual({ status: 'failed', attempts: MAX_OUTBOX_ATTEMPTS });
  });

  it('backs off exponentially and caps the delay', () => {
    const now = Date.UTC(2026, 0, 1);
    const first = new Date(nextAttemptAt(1, now)).getTime() - now;
    const third = new Date(nextAttemptAt(3, now)).getTime() - now;
    const capped = new Date(nextAttemptAt(20, now)).getTime() - now;
    expect(first).toBe(15_000);
    expect(third).toBe(60_000);
    expect(capped).toBe(300_000);
  });

  it('promotes an escrow_derived trade once the index shows the output', async () => {
    const db = await setup();
    const summary = await reconcileTrades(contextFor(db, makeClient([coin(SATS)])));
    expect(summary).toMatchObject({ checked: 1, funded: 1, errors: [] });
    const trade = await getTrade(db, TRADE_ID);
    expect(trade?.status).toBe('funded');
    expect(trade?.fundingTxid).toBe(FUNDING_TXID);
  });

  it('leaves the trade unchanged when the amount is wrong or the address differs', async () => {
    const wrongAmount = await setup();
    const wrong = await reconcileTrades(
      contextFor(wrongAmount, makeClient([coin(SATS - 1)]))
    );
    expect(wrong.funded).toBe(0);

    const wrongAddress = await setup();
    const mismatch = await reconcileTrades(
      contextFor(wrongAddress, makeClient([coin(SATS)], `tark1${'z'.repeat(50)}`))
    );
    expect(mismatch.mismatched).toBe(1);
  });

  it('skips terminal trades during reconciliation', async () => {
    const db = await setup({ status: 'released' });
    const summary = await reconcileTrades(contextFor(db, makeClient([coin(SATS)])));
    expect(summary.checked).toBe(0);
  });
});
