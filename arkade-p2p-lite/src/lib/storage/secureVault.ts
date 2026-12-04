/**
 * Bóveda cifrada de la mnemónica.
 *
 * La frase nunca se guarda legible: se cifra con una clave derivada de la
 * passphrase del usuario y el blob resultante se guarda en SecureStore, que en
 * Android está respaldado por el Keystore. La passphrase es obligatoria; la
 * biometría es solo un atajo opcional.
 *
 * Ninguna función de este archivo registra la frase ni la passphrase.
 */
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { generateMnemonic, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

const VAULT_KEY = 'arkadep2p.vault.v1';
const BIOMETRIC_KEY = 'arkadep2p.passphraseBio.v1';
const BIOMETRIC_FLAG_KEY = 'arkadep2p.biometricEnabled.v1';
const QUICK_KEY = 'arkadep2p.quickMnemonic.v1';
const MARKER_KEY = 'arkadep2p.hasWallet.v1';

export const MIN_PASSPHRASE_LENGTH = 8;

const KDF_ITERATIONS = 210_000;
const SALT_BYTES = 16;
const NONCE_BYTES = 24;
const KEY_BYTES = 32;

const secureOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const biometricOptions: SecureStore.SecureStoreOptions = {
  ...secureOptions,
  requireAuthentication: true,
  authenticationPrompt: 'Desbloquea Arkade P2P Lite',
};

interface VaultBlob {
  v: 1;
  kdf: 'pbkdf2-sha256';
  iter: number;
  salt: string;
  nonce: string;
  ciphertext: string;
}

export function canUseBiometrics(): boolean {
  try {
    return SecureStore.canUseBiometricAuthentication();
  } catch {
    return false;
  }
}

export function generateWalletMnemonic(): string {
  return generateMnemonic(wordlist, 128);
}

export function normalizeMnemonic(mnemonic: string): string {
  return mnemonic.trim().toLowerCase().split(/\s+/).join(' ');
}

export function isValidMnemonic(mnemonic: string): boolean {
  return validateMnemonic(normalizeMnemonic(mnemonic), wordlist);
}

export function validatePassphrase(passphrase: string): void {
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(
      `La passphrase debe tener al menos ${MIN_PASSPHRASE_LENGTH} caracteres.`
    );
  }
}

function deriveKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): Uint8Array {
  return pbkdf2(sha256, utf8ToBytes(passphrase.normalize('NFKC')), salt, {
    c: iterations,
    dkLen: KEY_BYTES,
  });
}

/** La frase BIP39 es ASCII, así que los bytes se decodifican directamente. */
function decodePhrase(bytes: Uint8Array): string {
  return String.fromCharCode(...Array.from(bytes));
}

function encryptPhrase(phrase: string, passphrase: string): VaultBlob {
  const salt = Crypto.getRandomBytes(SALT_BYTES);
  const nonce = Crypto.getRandomBytes(NONCE_BYTES);
  const key = deriveKey(passphrase, salt, KDF_ITERATIONS);
  const ciphertext = xchacha20poly1305(key, nonce).encrypt(utf8ToBytes(phrase));
  return {
    v: 1,
    kdf: 'pbkdf2-sha256',
    iter: KDF_ITERATIONS,
    salt: bytesToHex(salt),
    nonce: bytesToHex(nonce),
    ciphertext: bytesToHex(ciphertext),
  };
}

async function readVault(): Promise<VaultBlob | null> {
  try {
    const raw = await SecureStore.getItemAsync(VAULT_KEY, secureOptions);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as VaultBlob;
    if (
      parsed?.v !== 1 ||
      parsed.kdf !== 'pbkdf2-sha256' ||
      typeof parsed.salt !== 'string' ||
      typeof parsed.nonce !== 'string' ||
      typeof parsed.ciphertext !== 'string'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function decryptVault(blob: VaultBlob, passphrase: string): string {
  let phrase: string;
  try {
    const key = deriveKey(
      passphrase,
      hexToBytes(blob.salt),
      blob.iter || KDF_ITERATIONS
    );
    const plaintext = xchacha20poly1305(key, hexToBytes(blob.nonce)).decrypt(
      hexToBytes(blob.ciphertext)
    );
    phrase = decodePhrase(plaintext);
  } catch {
    throw new Error('Passphrase incorrecta. Inténtalo de nuevo.');
  }

  if (!isValidMnemonic(phrase)) {
    throw new Error('El contenido guardado no es una frase válida.');
  }
  return normalizeMnemonic(phrase);
}

async function writeVault(phrase: string, passphrase: string): Promise<void> {
  const blob = encryptPhrase(phrase, passphrase);
  await SecureStore.setItemAsync(VAULT_KEY, JSON.stringify(blob), secureOptions);
}

export async function hasStoredWallet(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(MARKER_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function hasBiometricUnlock(): Promise<boolean> {
  try {
    if ((await SecureStore.getItemAsync(BIOMETRIC_FLAG_KEY)) !== '1') {
      return false;
    }
    return canUseBiometrics();
  } catch {
    return false;
  }
}

export interface CreateWalletOptions {
  mnemonic: string;
  passphrase: string;
  useBiometrics?: boolean;
}

export interface CreateWalletResult {
  biometricEnabled: boolean;
}

/**
 * Crea la bóveda. Si la biometría falla, la billetera sigue siendo usable con
 * la passphrase: nunca se pierde acceso por un problema del sensor.
 */
export async function createWalletSecrets({
  mnemonic,
  passphrase,
  useBiometrics = false,
}: CreateWalletOptions): Promise<CreateWalletResult> {
  const phrase = normalizeMnemonic(mnemonic);
  if (!isValidMnemonic(phrase)) {
    throw new Error('La frase de recuperación no es válida.');
  }
  validatePassphrase(passphrase);

  if (!(await SecureStore.isAvailableAsync())) {
    throw new Error(
      'El almacenamiento seguro no está disponible en este dispositivo.'
    );
  }

  await Promise.all(
    [BIOMETRIC_KEY, BIOMETRIC_FLAG_KEY].map(key =>
      SecureStore.deleteItemAsync(key).catch(() => undefined)
    )
  );
  await writeVault(phrase, passphrase);

  let biometricEnabled = false;
  if (useBiometrics && canUseBiometrics()) {
    try {
      await SecureStore.setItemAsync(
        BIOMETRIC_KEY,
        passphrase,
        biometricOptions
      );
      await SecureStore.setItemAsync(BIOMETRIC_FLAG_KEY, '1', secureOptions);
      biometricEnabled = true;
    } catch {
      await SecureStore.deleteItemAsync(BIOMETRIC_KEY).catch(() => undefined);
      await SecureStore.deleteItemAsync(BIOMETRIC_FLAG_KEY).catch(
        () => undefined
      );
    }
  }

  await SecureStore.setItemAsync(MARKER_KEY, '1', secureOptions);
  return { biometricEnabled };
}

export async function loadMnemonicWithPassphrase(
  passphrase: string
): Promise<string> {
  const vault = await readVault();
  if (!vault) {
    throw new Error('No se encontró una billetera guardada.');
  }
  return decryptVault(vault, passphrase);
}

export async function loadMnemonicWithBiometrics(): Promise<string> {
  if (!(await hasBiometricUnlock())) {
    throw new Error('El desbloqueo con biometría no está configurado.');
  }

  let passphrase: string | null = null;
  try {
    passphrase = await SecureStore.getItemAsync(BIOMETRIC_KEY, biometricOptions);
  } catch {
    throw new Error(
      'No se pudo usar la biometría. Introduce tu passphrase para desbloquear.'
    );
  }
  if (!passphrase) {
    throw new Error('Introduce tu passphrase para desbloquear.');
  }
  return loadMnemonicWithPassphrase(passphrase);
}

export async function deleteWalletSecrets(): Promise<void> {
  await Promise.all(
    [
      VAULT_KEY,
      BIOMETRIC_KEY,
      BIOMETRIC_FLAG_KEY,
      QUICK_KEY,
      MARKER_KEY,
    ].map(key => SecureStore.deleteItemAsync(key).catch(() => undefined))
  );
}

/**
 * Desbloqueo rápido opcional. Solo se usa cuando el usuario desactiva el
 * bloqueo de pantalla en Configuración: la frase queda en el almacén seguro
 * del sistema (Keystore en Android), sin la capa PBKDF2. Es una comodidad para
 * probar en mutinynet y la app lo advierte en la UI.
 */
export async function enableQuickUnlock(mnemonic: string): Promise<void> {
  await SecureStore.setItemAsync(
    QUICK_KEY,
    normalizeMnemonic(mnemonic),
    secureOptions
  );
}

export async function disableQuickUnlock(): Promise<void> {
  await SecureStore.deleteItemAsync(QUICK_KEY).catch(() => undefined);
}

export async function hasQuickUnlock(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(QUICK_KEY, secureOptions)) !== null;
  } catch {
    return false;
  }
}

export async function loadMnemonicQuick(): Promise<string | null> {
  try {
    const phrase = await SecureStore.getItemAsync(QUICK_KEY, secureOptions);
    if (!phrase || !isValidMnemonic(phrase)) return null;
    return normalizeMnemonic(phrase);
  } catch {
    return null;
  }
}
