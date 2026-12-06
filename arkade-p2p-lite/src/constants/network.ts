/**
 * Constantes de red y guardas del prototipo.
 *
 * Este APK es educativo y solo habla con mutinynet. Mainnet está deshabilitado
 * por una bandera de compilación y por una comprobación en tiempo de ejecución:
 * un build mal configurado debe fallar, no arriesgar fondos reales.
 */

export const NETWORK = {
  name: 'mutinynet',
  operatorUrl: 'https://mutinynet.arkade.sh',
  indexerUrl: 'https://mutinynet.arkade.sh',
  emulatorUrl: 'https://emulator.mutinynet.arkade.sh',
  esploraUrl: 'https://mempool.mutinynet.arkade.sh/api',
  explorerUrl: 'https://explorer.mutinynet.arkade.sh',
  hrp: 'tark',
} as const;

export type NetworkName = typeof NETWORK.name;

/** Relays públicos por defecto; el usuario puede cambiarlos en ajustes. */
export const DEFAULT_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.primal.net',
] as const;

/** NIP-69: libro de órdenes P2P addressable. */
export const ORDER_KIND = 38383;
/** NIP-59: sobre de regalo para DMs privados. */
export const DM_WRAP_KIND = 1059;
/** NIP-17: mensaje directo privado dentro del sobre. */
export const DM_INNER_KIND = 14;
/** Reputación: evento addressable con d = tradeId, p = evaluado. */
export const RATING_KIND = 38384;
export const RATING_TAG = 'arkade-p2p-rating';

export const MIN_SATS = 500;
export const MAX_PAYMENT_METHOD_LENGTH = 80;
export const DEFAULT_TIMEOUT_SECONDS = 30 * 60;
/**
 * Mínimo práctico: por debajo de 3 minutos el vendedor no tiene margen para
 * fondear y que la contraparte confirme el depósito antes del timeout.
 */
export const MIN_TRADE_TIMEOUT_SECONDS = 3 * 60;
export const DEFAULT_ORDER_EXPIRY_MINUTES = 60;
/**
 * Delay de salida unilateral de mutinynet. Es una constante del operador; si
 * rota, cambia la dirección del escrow y ambas partes deben actualizar la app.
 */
export const DEFAULT_OPERATOR_EXIT_DELAY = 2048;

/**
 * Nunca se habilita en builds educativos. Si en el futuro se quiere mainnet,
 * debe ser un build explícito y separado.
 */
export const MAINNET_ENABLED = false;

export const isMainnet = (network: string): boolean =>
  network === 'bitcoin' || network === 'mainnet';

/**
 * Lanza si la red no es mutinynet. Se llama antes de crear cualquier sesión.
 */
export function assertTestnet(network: string = NETWORK.name): void {
  if (isMainnet(network) || network !== NETWORK.name) {
    throw new Error(
      `Red no permitida: ${network}. Este prototipo solo funciona en mutinynet.`
    );
  }
}

/** Comprueba que una dirección pertenece a mutinynet (`tark1...`). */
export function assertTestnetAddress(address: string): void {
  if (!address.startsWith(`${NETWORK.hrp}1`)) {
    throw new Error(
      `Dirección fuera de mutinynet: ${address.slice(0, 12)}...`
    );
  }
}
