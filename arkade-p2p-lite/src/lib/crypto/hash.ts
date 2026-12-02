/**
 * Helpers de hash compartidos. No guardan ni exponen secretos.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export const sha256Bytes = (bytes: Uint8Array): Uint8Array => sha256(bytes);

export const sha256Hex = (text: string): string =>
  bytesToHex(sha256(utf8ToBytes(text)));

export const toHex = (bytes: Uint8Array): string => bytesToHex(bytes);

export const fromHex = (hex: string): Uint8Array => {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) {
    throw new Error('Hex de longitud impar.');
  }
  return hexToBytes(clean);
};
