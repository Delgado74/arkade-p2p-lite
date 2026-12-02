/**
 * Guardas de transición y timeout (US4).
 *
 * Una transición al mismo estado es idempotente (`noop`). Cualquier salto no
 * declarado en la máquina de estados se rechaza antes de tocar fondos.
 */
import { isCancelEligible, cancelEligibleAt } from '../escrow/locktime';
import { assertTransition, isTerminal, type TradeStatus } from './state';

export type TransitionOutcome = 'applied' | 'noop';

export function ensureTransition(
  from: TradeStatus,
  to: TradeStatus
): TransitionOutcome {
  if (from === to) return 'noop';
  assertTransition(from, to);
  return 'applied';
}

export function assertNotTerminal(
  status: TradeStatus,
  action: string
): void {
  if (isTerminal(status)) {
    throw new Error(`El comercio ya terminó; no se puede ${action}.`);
  }
}

/**
 * `cancel` sólo es válido después de `timeoutAt`, y la app espera un margen
 * para no chocar con el reloj del emulador.
 */
export function assertCancelEligible(
  timeoutAt: number,
  nowSeconds: number
): void {
  if (!isCancelEligible(timeoutAt, nowSeconds)) {
    const wait = Math.max(0, cancelEligibleAt(timeoutAt) - nowSeconds);
    throw new Error(
      `Todavía no se puede cancelar: faltan ${wait} s para que el timeout ` +
        'sea aceptado por el emulador.'
    );
  }
}
