/**
 * Identidades derivadas de la misma mnemónica:
 * - Nostr: NIP-06, ruta m/44'/1237'/0'/0/0.
 * - Arkade: la que implementa `MnemonicIdentity` del SDK.
 *
 * Ambas claves se derivan en el dispositivo y se descartan al bloquear.
 */
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { MnemonicIdentity, type Identity } from '@arkade-os/sdk';
import { getPublicKey } from 'nostr-tools';

export const NOSTR_DERIVATION_PATH = "m/44'/1237'/0'/0/0";

export function normalizeMnemonic(mnemonic: string): string {
  return mnemonic.trim().toLowerCase().split(/\s+/).join(' ');
}

export function assertMnemonic(mnemonic: string): string {
  const phrase = normalizeMnemonic(mnemonic);
  const words = phrase.split(' ');
  if (words.length < 12 || words.some(word => !wordlist.includes(word))) {
    throw new Error('La frase de recuperación no es válida.');
  }
  return phrase;
}

export type NostrIdentity = {
  secretKey: Uint8Array;
  pubkey: string;
};

export function nostrIdentityFromMnemonic(mnemonic: string): NostrIdentity {
  const seed = mnemonicToSeedSync(assertMnemonic(mnemonic));
  const derived = HDKey.fromMasterSeed(seed).derive(NOSTR_DERIVATION_PATH);
  if (!derived.privateKey) {
    throw new Error('No se pudo derivar la clave Nostr.');
  }
  return {
    secretKey: derived.privateKey,
    pubkey: getPublicKey(derived.privateKey),
  };
}

export function arkadeIdentityFromMnemonic(mnemonic: string): Identity {
  return MnemonicIdentity.fromMnemonic(assertMnemonic(mnemonic), {
    isMainnet: false,
  });
}
