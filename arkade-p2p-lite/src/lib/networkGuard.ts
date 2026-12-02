/**
 * Guardas de red. Cualquier ruta que pueda firmar o mover fondos pasa por
 * aquí antes de abrir una sesión Arkade.
 */
import {
  MAINNET_ENABLED,
  NETWORK,
  assertTestnet,
  assertTestnetAddress,
  isMainnet,
} from '../constants/network';

export class MainnetBlockedError extends Error {
  constructor() {
    super(
      'Mainnet está deshabilitado en este prototipo. Solo se permite mutinynet.'
    );
    this.name = 'MainnetBlockedError';
  }
}

export function assertSupportedNetwork(network: string = NETWORK.name): void {
  if (!MAINNET_ENABLED && isMainnet(network)) {
    throw new MainnetBlockedError();
  }
  assertTestnet(network);
}

export function assertSupportedAddress(address: string): void {
  assertTestnetAddress(address);
}

export const networkLabel = `Mutinynet (${NETWORK.operatorUrl})`;
