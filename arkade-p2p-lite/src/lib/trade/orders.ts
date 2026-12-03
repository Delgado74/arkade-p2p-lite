/**
 * Persistencia y reconciliación del libro de órdenes. Los eventos de relay son
 * la fuente pública; SQLite es la caché que permite abrir la app sin red.
 */
import type { NostrClient } from '../nostr/client';
import type { OrderEventInput } from '../nostr/orders';
import { parseOrderEvent, type Order, type OrderStatus } from '../validation/schemas';
import { upsertOrder } from '../storage/repositories';
import type { SqlExecutor } from '../storage/migrations';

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
      const previous = latest.get(order.id);
      if (!previous || order.createdAt >= previous.createdAt) {
        latest.set(order.id, order);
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
