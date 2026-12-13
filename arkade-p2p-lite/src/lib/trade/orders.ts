/**
 * Persistencia y reconciliación del libro de órdenes. Los eventos de relay son
 * la fuente pública; SQLite es la caché que permite abrir la app sin red.
 */
import type { NostrClient } from '../nostr/client';
import type { OrderEventInput } from '../nostr/orders';
import { parseOrderEvent, type Order, type OrderStatus } from '../validation/schemas';
import {
  getOrder,
  updateOrderStatus,
  upsertOrder,
} from '../storage/repositories';
import type { SqlExecutor } from '../storage/migrations';
import type { TradeContext } from './context';

export type IngestResult = {
  orders: Order[];
  skipped: number;
};

/**
 * De varios eventos con el mismo `d`, solo el más reciente cuenta. Un relay
 * puede devolver la versión antigua y la nueva de la misma orden.
 */
export function selectLatestOrders(
  events: unknown[],
  nowSeconds: number = Math.floor(Date.now() / 1000)
): IngestResult {
  const latest = new Map<string, Order>();
  let skipped = 0;

  for (const candidate of events) {
    try {
      const order = parseOrderEvent(candidate, nowSeconds);
      // Clave NIP-33: (makerPubkey, d) impide que un tercero sobrescriba la
      // orden de otro maker reutilizando el mismo tag `d`.
      const key = `${order.makerPubkey}:${order.id}`;
      const previous = latest.get(key);
      if (!previous || order.createdAt >= previous.createdAt) {
        latest.set(key, order);
      }
    } catch {
      skipped += 1;
    }
  }

  return { orders: [...latest.values()], skipped };
}

/** Aplica eventos validados a SQLite y devuelve las órdenes más recientes. */
export async function ingestOrderEvents(
  db: SqlExecutor,
  events: unknown[],
  nowSeconds: number = Math.floor(Date.now() / 1000)
): Promise<IngestResult> {
  const result = selectLatestOrders(events, nowSeconds);
  for (const order of result.orders) {
    await upsertOrder(db, order);
  }
  return result;
}

/**
 * Firma, publica y guarda una orden. Si ningún relay la acepta, no se guarda:
 * una orden local que no existe en la red solo confunde al usuario.
 */
export async function publishAndStoreOrder(
  db: SqlExecutor,
  nostr: NostrClient,
  input: OrderEventInput & { payoutAddress?: string },
  status: OrderStatus = 'pending'
): Promise<Order> {
  const published = await nostr.publishOrder(input, status);
  const order = {
    ...parseOrderEvent(published),
    payoutAddress: input.payoutAddress ?? null,
  };
  await upsertOrder(db, order);
  return order;
}

const orderInputFor = (order: Order): OrderEventInput => ({
  id: order.id,
  side: order.side,
  sats: order.sats,
  fiatAmount: order.fiatAmount,
  currency: order.currency,
  paymentMethod: order.paymentMethod,
  expiresAt: order.expiresAt,
});

/**
 * Cierra una orden (`success`, `canceled`) y la saca del libro. Solo el maker
 * puede publicar la nueva versión porque el evento lo firma con su clave; en
 * el otro dispositivo basta con actualizar la caché local.
 */
export async function closeOrder(
  ctx: TradeContext,
  orderId: string,
  status: Extract<OrderStatus, 'success' | 'canceled'>
): Promise<void> {
  const order = await getOrder(ctx.db, orderId);
  if (!order) return;
  if (order.status === status) return;

  if (order.makerPubkey === ctx.wallet.nostr.pubkey) {
    try {
      await ctx.nostr.publishOrder(orderInputFor(order), status);
    } catch {
      // Sin relay la orden local sigue cerrada: no se puede volver a tomar
      // porque el comercio ya existe o ya terminó.
    }
  }
  await updateOrderStatus(ctx.db, orderId, status);
}
