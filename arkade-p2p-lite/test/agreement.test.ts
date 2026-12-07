import {
  AGREEMENT_FIELDS,
  buildAgreement,
  canonicalAgreementJson,
  escrowAgreementSchema,
  oracleMessageHash,
  parametersHash,
  releaseMessageHash,
  releaseMessageText,
  resolveMessageHash,
  resolveMessageText,
} from '../src/lib/escrow/agreement';
import { DEMO_PANEL } from '../src/constants/arbiters';
import { PROGRAMS } from './fixtures';

const HEX = (char: string) => char.repeat(64);

const baseInput = () => ({
  tradeId: 'trade-1',
  orderId: 'order-1',
  programHash: PROGRAMS.hash,
  satsSellerNostrPubkey: HEX('a'),
  fiatBuyerNostrPubkey: HEX('b'),
  satsSellerArkadePubkey: HEX('c'),
  fiatBuyerArkadePubkey: HEX('d'),
  releaseAuthorityPubkey: HEX('c'),
  arbiterArkadePubkeys: [...DEMO_PANEL.arbiterArkadePubkeys],
  sellerPayoutAddress: 'tark1seller',
  buyerPayoutAddress: 'tark1buyer',
  sats: 10_000,
  timeoutAt: 1_800_000_000,
  operatorUrl: 'https://mutinynet.arkade.sh',
  emulatorUrl: 'https://emulator.mutinynet.arkade.sh',
  operatorExitDelay: 2048,
  operatorServerKey: '02'.padEnd(66, '0'),
  emulatorKey: '03'.padEnd(66, '0'),
});

describe('escrow agreement', () => {
  it('pins the canonical field order', () => {
    expect(AGREEMENT_FIELDS[0]).toBe('version');
    expect(AGREEMENT_FIELDS.at(-1)).toBe('emulatorKey');
    expect(new Set(AGREEMENT_FIELDS).size).toBe(AGREEMENT_FIELDS.length);
  });

  it('derives both hashes from the trade id', () => {
    expect(releaseMessageText('abc')).toBe('arkade-p2p:release:abc');
    const release = releaseMessageHash('abc');
    expect(release).toHaveLength(64);
    expect(oracleMessageHash(release)).toHaveLength(64);
    expect(oracleMessageHash(release)).not.toBe(release);
  });

  it('builds a valid agreement and a stable parameters hash', () => {
    const agreement = buildAgreement(baseInput());
    expect(agreement.version).toBe(2);
    expect(agreement.network).toBe('mutinynet');
    expect(agreement.releaseAuthorityPubkey).toBe(
      agreement.satsSellerArkadePubkey
    );
    expect(parametersHash(agreement)).toBe(parametersHash(agreement));
    expect(canonicalAgreementJson(agreement)).not.toContain(' ');
  });

  it('rejects a release authority different from the seller', () => {
    expect(() =>
      buildAgreement({ ...baseInput(), releaseAuthorityPubkey: HEX('e') })
    ).toThrow();
  });

  it('rejects duplicated parties', () => {
    expect(() =>
      buildAgreement({ ...baseInput(), fiatBuyerNostrPubkey: HEX('a') })
    ).toThrow();
    expect(() =>
      buildAgreement({ ...baseInput(), fiatBuyerArkadePubkey: HEX('c') })
    ).toThrow();
  });

  it('rejects a tampered hash', () => {
    const agreement = buildAgreement(baseInput());
    expect(() =>
      escrowAgreementSchema.parse({
        ...agreement,
        oracleMessageHash: HEX('f'),
      })
    ).toThrow();
  });

  it('rejects a missing canonical field', () => {
    const agreement = buildAgreement(baseInput()) as Record<string, unknown>;
    delete agreement.emulatorKey;
    expect(() => canonicalAgreementJson(agreement)).toThrow(/emulatorKey/);
  });

  it('binds the resolve digest to the trade, both keys, and the amount', () => {
    const text = resolveMessageText('trade-1', HEX('c'), HEX('d'), 10_000);
    expect(text).toBe(`arkade-p2p:resolve:trade-1:${HEX('c')}:${HEX('d')}:10000`);
    expect(resolveMessageHash('trade-1', HEX('c'), HEX('d'), 10_000)).toBe(
      resolveMessageHash('trade-1', HEX('c'), HEX('d'), 10_000)
    );
    expect(resolveMessageHash('trade-2', HEX('c'), HEX('d'), 10_000)).not.toBe(
      resolveMessageHash('trade-1', HEX('c'), HEX('d'), 10_000)
    );
    expect(resolveMessageHash('trade-1', HEX('c'), HEX('e'), 10_000)).not.toBe(
      resolveMessageHash('trade-1', HEX('c'), HEX('d'), 10_000)
    );
    expect(resolveMessageHash('trade-1', HEX('c'), HEX('d'), 20_000)).not.toBe(
      resolveMessageHash('trade-1', HEX('c'), HEX('d'), 10_000)
    );
  });

  it('stores the double hash the contract compares against', () => {
    const agreement = buildAgreement(baseInput());
    const text = resolveMessageText(
      agreement.tradeId,
      agreement.satsSellerArkadePubkey,
      agreement.fiatBuyerArkadePubkey,
      agreement.sats
    );
    expect(agreement.resolveMessageText).toBe(text);
    expect(agreement.resolveMessageHash).toBe(resolveMessageHash(
      agreement.tradeId,
      agreement.satsSellerArkadePubkey,
      agreement.fiatBuyerArkadePubkey,
      agreement.sats
    ));
    expect(agreement.resolveOracleHash).toBe(
      oracleMessageHash(agreement.resolveMessageHash)
    );
  });

  it('keeps the resolve digest distinct from the release digest', () => {
    const agreement = buildAgreement(baseInput());
    expect(agreement.resolveMessageText).not.toBe(agreement.releaseMessageText);
    expect(agreement.resolveMessageHash).not.toBe(agreement.releaseMessageHash);
    expect(agreement.resolveOracleHash).not.toBe(agreement.oracleMessageHash);
  });

  it('rejects a panel that is duplicated, unordered, too small, or includes a party', () => {
    const [first, second, third] = DEMO_PANEL.arbiterArkadePubkeys;
    expect(() =>
      buildAgreement({
        ...baseInput(),
        arbiterArkadePubkeys: [first, second, second],
      })
    ).toThrow();
    expect(() =>
      buildAgreement({
        ...baseInput(),
        arbiterArkadePubkeys: [second, first, third],
      })
    ).toThrow();
    expect(() =>
      buildAgreement({
        ...baseInput(),
        arbiterArkadePubkeys: [first, second] as unknown as [string, string, string],
      })
    ).toThrow();
    expect(() =>
      buildAgreement({
        ...baseInput(),
        arbiterArkadePubkeys: [first, HEX('c'), third],
      })
    ).toThrow();
    expect(() =>
      buildAgreement({
        ...baseInput(),
        arbiterArkadePubkeys: [first, HEX('d'), third],
      })
    ).toThrow();
  });

  it('rejects a resolve text or hash that does not match the escrow', () => {
    const agreement = buildAgreement(baseInput());
    expect(() =>
      escrowAgreementSchema.parse({
        ...agreement,
        resolveMessageText: 'arkade-p2p:resolve:other',
      })
    ).toThrow();
    expect(() =>
      escrowAgreementSchema.parse({
        ...agreement,
        resolveMessageHash: HEX('f'),
      })
    ).toThrow();
    expect(() =>
      escrowAgreementSchema.parse({
        ...agreement,
        resolveOracleHash: HEX('f'),
      })
    ).toThrow();
  });
});
