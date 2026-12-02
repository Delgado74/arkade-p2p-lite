/**
 * Reconciliación al arrancar (US5).
 *
 * Relee los comercios no terminales de SQLite, re-deriva el escrow desde el
 * acuerdo guardado y, si el índice ya muestra la salida exacta, marca el
 * comercio como fondeado. Un fallo de red se registra y no impide arrancar.
 */
import {
  getAgreement,
  listTrades,
  nowIso,
  updateTrade,
} from '../storage/repositories';
import { escrowContract } from '../escrow/derive';
import { readEscrowOutputs, selectExactOutput } from '../escrow/verifyFunding';
import type { TradeContext } from './context';
import { isTerminal } from './state';

export type RecoverySummary = {
  checked: number;
  funded: number;
  mismatched: number;
  errors: string[];
};

/**
 * Sólo auto-corrige `escrow_derived -> funded`: es seguro y observable en el
 * índice. Una salida ausente en `funded`/`fiat_sent` no se interpreta como
 * liberación o cancelación porque el índice no dice cuál ganó; ese estado lo
 * confirman los DM y las txids.
 */
export async function reconcileTrades(
  ctx: TradeContext
): Promise<RecoverySummary> {
  const summary: RecoverySummary = {
    checked: 0,
    funded: 0,
    mismatched: 0,
    errors: [],
  };

  const trades = await listTrades(ctx.db);
  for (const trade of trades) {
    if (isTerminal(trade.status)) continue;
    summary.checked += 1;

    try {
      const stored = await getAgreement(ctx.db, trade.id);
      if (!stored) continue;

      if (trade.escrowAddress && trade.escrowAddress !== stored.address) {
        summary.mismatched += 1;
        continue;
      }

      const contract = escrowContract(ctx.client, stored.agreement);
      if (contract.address !== stored.address) {
        summary.mismatched += 1;
        continue;
      }

      if (trade.status !== 'escrow_derived') continue;

      const outputs = await readEscrowOutputs(ctx.client, stored.agreement);
      const output = selectExactOutput(outputs, stored.agreement.sats);
      if (!output) continue;

      const stamp = nowIso();
      await updateTrade(ctx.db, trade.id, {
        status: 'funded',
        fundingTxid: trade.fundingTxid ?? output.txid,
        fundedAt: trade.fundedAt ?? stamp,
      });
      summary.funded += 1;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Error desconocido.';
      // Sin datos sensibles: sólo el id local y el motivo.
      summary.errors.push(`${trade.id}: ${message}`);
    }
  }

  return summary;
}
