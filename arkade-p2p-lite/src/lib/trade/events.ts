/**
 * Aplicación idempotente de mensajes de comercio (US5).
 *
 * Cada rumor NIP-17 se registra una sola vez. Si el mismo evento llega por
 * varios relays o tras reiniciar la app, `processed_events` lo descarta sin
 * volver a mover estado ni fondos.
 */
import {
  getTrade,
  hasProcessedEvent,
  markProcessedEvent,
  saveMessage,
} from '../storage/repositories';
import { processIncomingEnvelope } from './take';
import type { TradeContext } from './context';

export type IncomingEvent = {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  content: string;
};

export type ApplyResult = 'applied' | 'ignored' | 'duplicate';

function tradeIdFromContent(content: string): string | null {
  try {
    const parsed: unknown = JSON.parse(content);
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as { tradeId?: unknown }).tradeId === 'string'
    ) {
      return (parsed as { tradeId: string }).tradeId;
    }
  } catch {
    // Contenido no JSON: se enruta igual para descartarlo sin loguear.
  }
  return null;
}

/**
 * Guarda el mensaje y lo procesa una sola vez. Los errores de negocio se
 * propagan y el evento queda sin marcar para poder reintentarlo.
 */
export async function applyIncomingEvent(
  ctx: TradeContext,
  event: IncomingEvent
): Promise<ApplyResult> {
  if (await hasProcessedEvent(ctx.db, event.id)) return 'duplicate';

  const tradeId = tradeIdFromContent(event.content);
  const knownTrade = tradeId ? await getTrade(ctx.db, tradeId) : null;
  if (tradeId && knownTrade) {
    await saveMessage(ctx.db, {
      eventId: event.id,
      tradeId,
      authorPubkey: event.pubkey,
      kind: event.kind,
      content: event.content,
      createdAt: new Date(event.created_at * 1000).toISOString(),
    });
  }

  const result = await processIncomingEnvelope(
    ctx,
    event.content,
    event.pubkey
  );
  await markProcessedEvent(ctx.db, event.id, event.kind, tradeId);
  return result ? 'applied' : 'ignored';
}
