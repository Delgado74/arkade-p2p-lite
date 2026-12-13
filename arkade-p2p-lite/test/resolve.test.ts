import { DefaultVtxo, type Arkade, type Identity, type VirtualCoin } from '@arkade-os/sdk';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { DEMO_PANEL } from '../src/constants/arbiters';
import { NETWORK } from '../src/constants/network';
import {
  buildAgreement,
  resolveMessageHash,
  type EscrowAgreement,
} from '../src/lib/escrow/agreement';
import { escrowProgramHash } from '../src/lib/escrow/provider';
import {
  arbiterBranchFor,
  attestResolution,
  resolveDigest,
  resolveEscrow,
} from '../src/lib/escrow/resolve';
import type { UnlockedWallet } from '../src/lib/identity/wallet';
import type { NostrClient } from '../src/lib/nostr/client';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import type { TradeContext } from '../src/lib/trade/context';
import { createTestDatabase } from './sqlite';

const publicKey = (seed: number): Uint8Array =>
  secp256k1.getPublicKey(new Uint8Array(32).fill(seed), true).slice(1);

const serverKey = publicKey(40);
const emulatorKey = publicKey(41);
const SIGNATURE = new Uint8Array(64).fill(9);
const RESOLVE_TXID = 'e'.repeat(64);
const FUNDING_TXID = 'f'.repeat(64);

const addressFor = (seed: number): string =>
  new DefaultVtxo.Script({
    pubKey: publicKey(seed),
    serverPubKey: serverKey,
    csvTimelock: { type: 'seconds', value: 2048n },
  })
    .address('tark', serverKey)
    .encode();

const SELLER_ARKADE = bytesToHex(publicKey(10));
const BUYER_ARKADE = bytesToHex(publicKey(20));
const SATS = 10_000;
const TRADE_ID = '1'.repeat(32);

const agreement: EscrowAgreement = buildAgreement({
  tradeId: TRADE_ID,
  orderId: '2'.repeat(32),
  programHash: escrowProgramHash(),
  satsSellerNostrPubkey: 'a'.repeat(64),
  fiatBuyerNostrPubkey: 'b'.repeat(64),
  satsSellerArkadePubkey: SELLER_ARKADE,
  fiatBuyerArkadePubkey: BUYER_ARKADE,
  releaseAuthorityPubkey: SELLER_ARKADE,
  arbiterArkadePubkeys: [...DEMO_PANEL.arbiterArkadePubkeys],
  sellerPayoutAddress: addressFor(10),
  buyerPayoutAddress: addressFor(20),
  sats: SATS,
  timeoutAt: Math.floor(Date.now() / 1000) + 1800,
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

const makeWallet = (arkadePubkey: string): UnlockedWallet => ({
  mnemonic: 'test test test test test test test test test test test junk',
  nostr: { secretKey: new Uint8Array(32), pubkey: 'c'.repeat(64) },
  arkade: {
    signMessage: async () => SIGNATURE,
  } as unknown as Identity,
  arkadePubkey,
});

describe('arbiter resolution (v2)', () => {
  it('maps each arbiter pubkey to its covenant branch and rejects outsiders', () => {
    expect(arbiterBranchFor(agreement, DEMO_PANEL.arbiterArkadePubkeys[0])).toBe(
      'resolve1'
    );
    expect(arbiterBranchFor(agreement, DEMO_PANEL.arbiterArkadePubkeys[1])).toBe(
      'resolve2'
    );
    expect(arbiterBranchFor(agreement, DEMO_PANEL.arbiterArkadePubkeys[2])).toBe(
      'resolve3'
    );
    expect(arbiterBranchFor(agreement, SELLER_ARKADE)).toBeNull();
  });

  it('derives the bound resolve digest and executes the matching resolve branch', async () => {
    const { db } = await createTestDatabase();
    let calledBranch = '';
    const client = {
      serverKey,
      emulatorKey,
      contract: () => ({
        address: addressFor(10),
        getUtxos: async () => [coin(SATS)],
        functions: {
          resolve2: () => {
            calledBranch = 'resolve2';
            return {
              from: () => ({
                to: () => ({
                  send: async () => ({ txid: RESOLVE_TXID }),
                }),
              }),
            };
          },
        },
      }),
    } as unknown as Arkade;

    const ctx: TradeContext = {
      db,
      client,
      nostr: {} as NostrClient,
      wallet: makeWallet(DEMO_PANEL.arbiterArkadePubkeys[1]),
      address: addressFor(10),
      settings: DEFAULT_SETTINGS,
    };

    expect(Buffer.from(resolveDigest(agreement)).toString('hex')).toBe(
      resolveMessageHash(TRADE_ID, SELLER_ARKADE, BUYER_ARKADE, SATS)
    );

    const attestation = await attestResolution(ctx, agreement);
    expect(attestation.branch).toBe('resolve2');
    expect(attestation.signature).toEqual(SIGNATURE);

    const result = await resolveEscrow(ctx, agreement);
    expect(result).toEqual({ txid: RESOLVE_TXID, branch: 'resolve2' });
    expect(calledBranch).toBe('resolve2');
  });

  it('rejects resolution from a non-arbiter key', async () => {
    const { db } = await createTestDatabase();
    const ctx: TradeContext = {
      db,
      client: {} as Arkade,
      nostr: {} as NostrClient,
      wallet: makeWallet(BUYER_ARKADE),
      address: addressFor(20),
      settings: DEFAULT_SETTINGS,
    };
    await expect(resolveEscrow(ctx, agreement)).rejects.toThrow(/panel/);
  });
});
