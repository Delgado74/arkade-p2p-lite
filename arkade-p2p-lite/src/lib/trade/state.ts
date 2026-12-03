/**
 * Máquina de estados del comercio. Las transiciones terminales no se repiten.
 */

export const TRADE_STATUSES = [
  'created',
  'taken',
  'escrow_derived',
  'funded',
  'fiat_sent',
  'released',
  'refunded',
  'cancelled',
] as const;

export type TradeStatus = (typeof TRADE_STATUSES)[number];

export const TERMINAL_STATUSES: readonly TradeStatus[] = [
  'released',
  'refunded',
  'cancelled',
];

const TRANSITIONS: Record<TradeStatus, readonly TradeStatus[]> = {
  created: ['taken', 'cancelled'],
  taken: ['escrow_derived', 'cancelled'],
  // Sin sats en el escrow, cualquiera de las partes puede abortar antes de
  // fondear. Una vez fondeado, recuperar exige el timeout del contrato.
  escrow_derived: ['funded', 'cancelled'],
  funded: ['fiat_sent', 'released', 'refunded'],
  fiat_sent: ['released', 'refunded'],
  released: [],
  refunded: [],
  cancelled: [],
};

export const isTerminal = (status: TradeStatus): boolean =>
  TERMINAL_STATUSES.includes(status);

export const canTransition = (
  from: TradeStatus,
  to: TradeStatus
): boolean => TRANSITIONS[from].includes(to);

export function assertTransition(from: TradeStatus, to: TradeStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Transición no permitida: ${from} -> ${to}.`);
  }
}

/**
 * El vendedor de sats puede cancelar tras el timeout aunque el comprador diga
 * que pagó. Es el riesgo del perfil sin árbitro y la UI debe advertirlo.
 */
export const refundIsRisky = (status: TradeStatus): boolean =>
  status === 'fiat_sent';
