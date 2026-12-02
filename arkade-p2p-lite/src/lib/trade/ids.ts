/**
 * Identificadores deterministas. Un tradeId no depende del reloj: si dos
 * dispositivos derivan el mismo id desde la orden y el taker, pueden compararlo
 * antes de mover fondos.
 */
import { sha256Hex } from '../crypto/hash';

export const tradeIdFor = (orderId: string, takerNostrPubkey: string): string => {
  if (!orderId) throw new Error('Falta orderId.');
  if (!/^[0-9a-f]{64}$/.test(takerNostrPubkey)) {
    throw new Error('El pubkey del taker no es hex de 64.');
  }
  return sha256Hex(`arkade-p2p:trade:v1:${orderId}:${takerNostrPubkey}`);
};

/** Versión corta para mostrar en la UI; nunca se usa para firmar ni comparar. */
export const shortId = (value: string, length = 10): string =>
  value.length <= length ? value : `${value.slice(0, length)}…`;
