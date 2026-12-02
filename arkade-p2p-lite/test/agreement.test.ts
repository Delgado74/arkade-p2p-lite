import {
  AGREEMENT_FIELDS,
  buildAgreement,
  canonicalAgreementJson,
  escrowAgreementSchema,
  oracleMessageHash,
  parametersHash,
  releaseMessageHash,
  releaseMessageText,
} from '../src/lib/escrow/agreement';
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
    expect(agreement.version).toBe(1);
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
});
