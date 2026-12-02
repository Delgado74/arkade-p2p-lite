/**
 * Reloj del escrow (US4).
 *
 * `timeoutAt` es un instante absoluto en segundos. El emulador del operador
 * aplica el timeout con su propio reloj, no con el del dispositivo, así que la
 * UI usa un margen conservador antes de habilitar el cancel.
 */
import { NETWORK } from '../../constants/network';

/**
 * Margen entre el timeout del contrato y el cancel desde la app. Evita enviar
 * antes de tiempo por desfase del reloj local o del emulador.
 */
export const CANCEL_TIME_MARGIN_SECONDS = 60;

export type TimeoutState = 'waiting' | 'eligible' | 'expired';

export type TimeoutView = {
  state: TimeoutState;
  remainingSeconds: number;
  eligibleAt: number;
  label: string;
};

/** Instante (Unix) desde el que la app permite intentar el cancel. */
export const cancelEligibleAt = (timeoutAt: number): number =>
  timeoutAt + CANCEL_TIME_MARGIN_SECONDS;

export const isCancelEligible = (
  timeoutAt: number,
  nowSeconds: number
): boolean => nowSeconds >= cancelEligibleAt(timeoutAt);

export const remainingSeconds = (
  timeoutAt: number,
  nowSeconds: number
): number => Math.max(0, timeoutAt - nowSeconds);

const formatDuration = (seconds: number): string => {
  if (seconds <= 0) return '0s';
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return [
    days > 0 ? `${days}d` : '',
    hours > 0 ? `${hours}h` : '',
    minutes > 0 ? `${minutes}m` : '',
    `${rest}s`,
  ]
    .filter(Boolean)
    .join(' ');
};

/** Estado legible del timeout para la pantalla del comercio. */
export function timeoutView(
  timeoutAt: number,
  nowSeconds: number
): TimeoutView {
  const remaining = remainingSeconds(timeoutAt, nowSeconds);
  if (isCancelEligible(timeoutAt, nowSeconds)) {
    return {
      state: 'eligible',
      remainingSeconds: remaining,
      eligibleAt: cancelEligibleAt(timeoutAt),
      label: 'Timeout alcanzado: el vendedor ya puede cancelar',
    };
  }
  if (remaining === 0) {
    return {
      state: 'expired',
      remainingSeconds: 0,
      eligibleAt: cancelEligibleAt(timeoutAt),
      label: `Timeout alcanzado · cancel habilitado en ${formatDuration(
        CANCEL_TIME_MARGIN_SECONDS
      )}`,
    };
  }
  return {
    state: 'waiting',
    remainingSeconds: remaining,
    eligibleAt: cancelEligibleAt(timeoutAt),
    label: `Faltan ${formatDuration(remaining)} para el timeout`,
  };
}

/** Comprueba que el acuerdo usa la red y el operador pineados. */
export function assertEscrowNetwork(operatorUrl: string): void {
  if (operatorUrl !== NETWORK.operatorUrl) {
    throw new Error('El escrow no usa el operador pineado de la app.');
  }
}
