/**
 * Direcciones de cobro externas.
 *
 * La billetera de la app solo firma el escrow; los sats se fondean y se cobran
 * en billeteras indicadas por cada parte. Por eso el script de pago del
 * contrato sale de la dirección `tark1…`, no de la clave de firma.
 */
import { ArkAddress } from '@arkade-os/sdk';
import { NETWORK } from '../../constants/network';
import type { PayoutScript } from './agreement';
import { toHex } from '../crypto/hash';

export type DecodedPayoutAddress = {
  vtxoTaprootKey: Uint8Array;
  serverPubKey: Uint8Array;
  hrp: string;
  version: number;
};

/**
 * Decodifica y valida una dirección de cobro de mutinynet. Rechaza otra red,
 * otra versión o una cadena mal formada antes de que llegue al contrato.
 */
export function decodePayoutAddress(address: string): DecodedPayoutAddress {
  if (!address.startsWith(`${NETWORK.hrp}1`)) {
    throw new Error(
      `La dirección debe empezar por ${NETWORK.hrp}1 (mutinynet).`
    );
  }
  let decoded: ReturnType<typeof ArkAddress.decode>;
  try {
    decoded = ArkAddress.decode(address);
  } catch {
    throw new Error('La dirección de cobro no es una dirección Arkade válida.');
  }
  if (decoded.hrp !== NETWORK.hrp) {
    throw new Error('La dirección de cobro no pertenece a mutinynet.');
  }
  if (decoded.version !== 0) {
    throw new Error(`Versión de dirección no soportada: ${decoded.version}.`);
  }
  return {
    vtxoTaprootKey: decoded.vtxoTaprootKey,
    serverPubKey: decoded.serverPubKey,
    hrp: decoded.hrp,
    version: decoded.version,
  };
}

/** Devuelve la misma dirección si es válida; útil en formularios. */
export function assertPayoutAddress(address: string): string {
  decodePayoutAddress(address.trim());
  return address.trim();
}

/**
 * `ScriptPubKey` que espera el covenant: versión 1 (taproot) y la clave de
 * salida de la dirección como programa. Si se pasa `expectedServerKeyHex`,
 * rechaza direcciones que pertenezcan a otro operador.
 */
export function payoutScriptFromAddress(
  address: string,
  expectedServerKeyHex?: string
): PayoutScript {
  const decoded = decodePayoutAddress(address);
  if (expectedServerKeyHex) {
    const normalizeXOnly = (hex: string): string => {
      const lower = hex.toLowerCase();
      return lower.length === 66 ? lower.slice(2) : lower;
    };
    const actual = normalizeXOnly(toHex(decoded.serverPubKey));
    const expected = normalizeXOnly(expectedServerKeyHex);
    if (actual !== expected) {
      throw new Error(
        'La dirección de cobro pertenece a un operador Arkade distinto al del acuerdo.'
      );
    }
  }
  return { program: toHex(decoded.vtxoTaprootKey), version: 1 };
}
