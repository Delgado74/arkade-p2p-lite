/**
 * Acuerdo de escrow v2 (con panel de 3 árbitros 1-de-3): los parámetros
 * exactos que ambos pares deben derivar. Un solo campo distinto cambia el hash
 * y debe bloquear el fondeo.
 */
import { z } from 'zod';
import { NETWORK } from '../../constants/network';
import { sha256Bytes, sha256Hex, toHex, fromHex } from '../crypto/hash';
import {
  hex64Schema,
  unixSecondsSchema,
  xOnlyPubkeySchema,
} from '../validation/schemas';

/** Orden canónico de las claves. Cambiarlo cambia `parametersHash`. */
export const AGREEMENT_FIELDS = [
  'version',
  'network',
  'tradeId',
  'orderId',
  'programHash',
  'satsSellerNostrPubkey',
  'fiatBuyerNostrPubkey',
  'satsSellerArkadePubkey',
  'fiatBuyerArkadePubkey',
  'releaseAuthorityPubkey',
  'arbiterArkadePubkeys',
  'sellerPayoutAddress',
  'buyerPayoutAddress',
  'sats',
  'timeoutAt',
  'releaseMessageText',
  'releaseMessageHash',
  'oracleMessageHash',
  'resolveMessageText',
  'resolveMessageHash',
  'resolveOracleHash',
  'operatorUrl',
  'emulatorUrl',
  'operatorExitDelay',
  'operatorServerKey',
  'emulatorKey',
] as const;

export type AgreementField = (typeof AGREEMENT_FIELDS)[number];

export const escrowAgreementSchema = z
  .object({
    version: z.literal(2),
    network: z.literal(NETWORK.name),
    tradeId: z.string().min(1),
    orderId: z.string().min(1),
    programHash: hex64Schema,
    satsSellerNostrPubkey: hex64Schema,
    fiatBuyerNostrPubkey: hex64Schema,
    satsSellerArkadePubkey: xOnlyPubkeySchema,
    fiatBuyerArkadePubkey: xOnlyPubkeySchema,
    releaseAuthorityPubkey: xOnlyPubkeySchema,
    arbiterArkadePubkeys: z.array(xOnlyPubkeySchema).length(3),
    sellerPayoutAddress: z.string().startsWith('tark1'),
    buyerPayoutAddress: z.string().startsWith('tark1'),
    sats: z.number().int().min(500),
    timeoutAt: unixSecondsSchema,
    releaseMessageText: z.string().min(1),
    releaseMessageHash: hex64Schema,
    oracleMessageHash: hex64Schema,
    resolveMessageText: z.string().min(1),
    resolveMessageHash: hex64Schema,
    resolveOracleHash: hex64Schema,
    operatorUrl: z.string().url(),
    emulatorUrl: z.string().url(),
    operatorExitDelay: z.number().int().positive(),
    operatorServerKey: z.string().regex(/^[0-9a-f]{2,130}$/),
    emulatorKey: z.string().regex(/^[0-9a-f]{2,130}$/),
  })
  .superRefine((value, ctx) => {
    if (value.releaseAuthorityPubkey !== value.satsSellerArkadePubkey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'La autoridad de liberación debe ser el vendedor de sats.',
        path: ['releaseAuthorityPubkey'],
      });
    }
    if (value.satsSellerNostrPubkey === value.fiatBuyerNostrPubkey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Vendedor y comprador no pueden ser el mismo par.',
        path: ['fiatBuyerNostrPubkey'],
      });
    }
    if (value.satsSellerArkadePubkey === value.fiatBuyerArkadePubkey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Las claves Arkade de ambas partes deben diferir.',
        path: ['fiatBuyerArkadePubkey'],
      });
    }
    const expectedText = releaseMessageText(value.tradeId);
    if (value.releaseMessageText !== expectedText) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'releaseMessageText no corresponde al tradeId.',
        path: ['releaseMessageText'],
      });
    }
    const expectedRelease = sha256Hex(expectedText);
    if (value.releaseMessageHash !== expectedRelease) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'releaseMessageHash no coincide.',
        path: ['releaseMessageHash'],
      });
    }
    if (value.oracleMessageHash !== oracleMessageHash(expectedRelease)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'oracleMessageHash no coincide con el doble hash.',
        path: ['oracleMessageHash'],
      });
    }
    const arbiters = value.arbiterArkadePubkeys;
    if (new Set(arbiters).size !== arbiters.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'El panel no puede repetir árbitros.',
        path: ['arbiterArkadePubkeys'],
      });
    }
    for (let index = 1; index < arbiters.length; index += 1) {
      if (arbiters[index - 1] >= arbiters[index]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'El panel debe ir ordenado de forma ascendente.',
          path: ['arbiterArkadePubkeys'],
        });
        break;
      }
    }
    if (
      arbiters.includes(value.satsSellerArkadePubkey) ||
      arbiters.includes(value.fiatBuyerArkadePubkey)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Una parte del comercio no puede ser árbitro.',
        path: ['arbiterArkadePubkeys'],
      });
    }
    const expectedResolveText = resolveMessageText(
      value.tradeId,
      value.satsSellerArkadePubkey,
      value.fiatBuyerArkadePubkey,
      value.sats
    );
    if (value.resolveMessageText !== expectedResolveText) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'resolveMessageText no corresponde al escrow.',
        path: ['resolveMessageText'],
      });
    }
    const expectedResolve = sha256Hex(expectedResolveText);
    if (value.resolveMessageHash !== expectedResolve) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'resolveMessageHash no coincide.',
        path: ['resolveMessageHash'],
      });
    }
    if (value.resolveOracleHash !== oracleMessageHash(expectedResolve)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'resolveOracleHash no coincide con el doble hash.',
        path: ['resolveOracleHash'],
      });
    }
  });

export type EscrowAgreement = z.infer<typeof escrowAgreementSchema>;

export const releaseMessageText = (tradeId: string): string =>
  `arkade-p2p:release:${tradeId}`;

/** SHA-256 de los bytes UTF-8 del texto. Es el mensaje que firma el vendedor. */
export const releaseMessageHash = (tradeId: string): string =>
  sha256Hex(releaseMessageText(tradeId));

/** SHA-256 de los 32 bytes del hash anterior. Es lo que exige el contrato. */
export const oracleMessageHash = (releaseMessageHashHex: string): string =>
  toHex(sha256Bytes(fromHex(releaseMessageHashHex)));

/**
 * Texto de resolución. A diferencia del release, se ata al comercio concreto:
 * trade id, claves Arkade de ambas partes y sats. Así una firma de árbitro no
 * se puede reutilizar en otro escrow.
 */
export const resolveMessageText = (
  tradeId: string,
  sellerArkadePubkey: string,
  buyerArkadePubkey: string,
  sats: number
): string =>
  `arkade-p2p:resolve:${tradeId}:${sellerArkadePubkey}:${buyerArkadePubkey}:${sats}`;

/** SHA-256 de los bytes UTF-8 del texto de resolución. */
export const resolveMessageHash = (
  tradeId: string,
  sellerArkadePubkey: string,
  buyerArkadePubkey: string,
  sats: number
): string =>
  sha256Hex(
    resolveMessageText(tradeId, sellerArkadePubkey, buyerArkadePubkey, sats)
  );

/**
 * Serializa con el orden de claves fijo y sin espacios. `JSON.stringify` de un
 * objeto literal sigue el orden de inserción, así que se construye campo a
 * campo para no depender del orden del objeto de entrada.
 */
export function canonicalAgreementJson(
  agreement: Partial<Record<AgreementField, unknown>>
): string {
  const ordered: Record<string, unknown> = {};
  for (const field of AGREEMENT_FIELDS) {
    const value = agreement[field];
    if (value === undefined) {
      throw new Error(`Falta el campo ${field} en el acuerdo.`);
    }
    ordered[field] = value;
  }
  return JSON.stringify(ordered);
}

export function parametersHash(
  agreement: Partial<Record<AgreementField, unknown>>
): string {
  return sha256Hex(canonicalAgreementJson(agreement));
}

export type AgreementInput = Omit<
  EscrowAgreement,
  | 'version'
  | 'network'
  | 'releaseMessageText'
  | 'releaseMessageHash'
  | 'oracleMessageHash'
  | 'resolveMessageText'
  | 'resolveMessageHash'
  | 'resolveOracleHash'
>;

/** Construye y valida un acuerdo completo a partir de sus partes. */
export function buildAgreement(input: AgreementInput): EscrowAgreement {
  const text = releaseMessageText(input.tradeId);
  const releaseHash = releaseMessageHash(input.tradeId);
  const resolveText = resolveMessageText(
    input.tradeId,
    input.satsSellerArkadePubkey,
    input.fiatBuyerArkadePubkey,
    input.sats
  );
  const resolveHash = sha256Hex(resolveText);
  return escrowAgreementSchema.parse({
    ...input,
    version: 2,
    network: NETWORK.name,
    releaseMessageText: text,
    releaseMessageHash: releaseHash,
    oracleMessageHash: oracleMessageHash(releaseHash),
    resolveMessageText: resolveText,
    resolveMessageHash: resolveHash,
    resolveOracleHash: oracleMessageHash(resolveHash),
  });
}

/**
 * Argumentos del constructor del programa. `partyAScript.program` y
 * `partyBScript.program` se calculan con el SDK en `derive.ts` y aquí solo se
 * transportan como bytes.
 */
export type PayoutScript = { program: string; version: number };

export type EscrowContractArgs = {
  partyAPk: Uint8Array;
  partyBPk: Uint8Array;
  oraclePk: Uint8Array;
  arbiter1Pk: Uint8Array;
  arbiter2Pk: Uint8Array;
  arbiter3Pk: Uint8Array;
  oracleMessageHash: Uint8Array;
  resolveMessageHash: Uint8Array;
  'partyAScript.program': Uint8Array;
  'partyAScript.version': bigint;
  'partyBScript.program': Uint8Array;
  'partyBScript.version': bigint;
  amount: bigint;
  timeoutAt: bigint;
  exit: bigint;
};

export function escrowContractArgs(
  agreement: EscrowAgreement,
  payout: { seller: PayoutScript; buyer: PayoutScript },
  exitSequence: bigint
): EscrowContractArgs {
  return {
    partyAPk: fromHex(agreement.satsSellerArkadePubkey),
    partyBPk: fromHex(agreement.fiatBuyerArkadePubkey),
    oraclePk: fromHex(agreement.releaseAuthorityPubkey),
    arbiter1Pk: fromHex(agreement.arbiterArkadePubkeys[0]),
    arbiter2Pk: fromHex(agreement.arbiterArkadePubkeys[1]),
    arbiter3Pk: fromHex(agreement.arbiterArkadePubkeys[2]),
    oracleMessageHash: fromHex(agreement.oracleMessageHash),
    resolveMessageHash: fromHex(agreement.resolveOracleHash),
    'partyAScript.program': fromHex(payout.seller.program),
    'partyAScript.version': BigInt(payout.seller.version),
    'partyBScript.program': fromHex(payout.buyer.program),
    'partyBScript.version': BigInt(payout.buyer.version),
    amount: BigInt(agreement.sats),
    timeoutAt: BigInt(agreement.timeoutAt),
    exit: exitSequence,
  };
}
