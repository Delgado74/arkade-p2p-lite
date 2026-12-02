/**
 * Outbox persistente para eventos Nostr ya firmados (US5).
 *
 * Si ningún relay acepta un evento, se guarda completo en SQLite y se
 * reintenta con backoff exponencial. Nunca se guardan claves: el evento ya va
 * firmado y los sobres NIP-17 no revelan el contenido al relay.
 */
import type { Event } from 'nostr-tools';
import type { SqlExecutor } from '../storage/migrations';
import {
  enqueueOutbox,
  listDueOutbox,
  markOutbox,
  nowIso,
} from '../storage/repositories';

export const MAX_OUTBOX_ATTEMPTS = 8;
export const OUTBOX_BASE_DELAY_SECONDS = 15;
const OUTBOX_MAX_DELAY_SECONDS = 300;

type Publisher = {
  publishSigned(event: Event): Promise<void>;
};

export type OutboxContext = {
  db: SqlExecutor;
  nostr: Publisher;
};

export type FlushResult = {
  sent: number;
  retrying: number;
  failed: number;
};

/** Backoff exponencial acotado; `attempts` es el número ya intentado. */
export function nextAttemptAt(
  attempts: number,
  nowMs: number = Date.now()
): string {
  const exponent = Math.max(0, attempts - 1);
  const delay = Math.min(
    OUTBOX_BASE_DELAY_SECONDS * 2 ** exponent,
    OUTBOX_MAX_DELAY_SECONDS
  );
  return new Date(nowMs + delay * 1000).toISOString();
}

/** Persiste un evento firmado que no pudo entregarse. */
export async function persistSignedEvent(
  db: SqlExecutor,
  event: Event
): Promise<void> {
  await enqueueOutbox(db, event.id, JSON.stringify(event));
}

/**
 * Intenta entregar los eventos vencidos. Un fallo vuelve a `pending` con
 * backoff hasta `MAX_OUTBOX_ATTEMPTS`; después queda `failed` para inspección.
 */
export async function flushOutbox(
  ctx: OutboxContext,
  limit = 20
): Promise<FlushResult> {
  const due = await listDueOutbox(ctx.db, limit);
  const result: FlushResult = { sent: 0, retrying: 0, failed: 0 };

  for (const item of due) {
    const attempts = item.attempts + 1;
    try {
      const event = JSON.parse(item.payload) as Event;
      if (!event || typeof event.id !== 'string') {
        throw new Error('Evento del outbox inválido.');
      }
      await ctx.nostr.publishSigned(event);
      await markOutbox(ctx.db, item.id, 'sent', attempts, nowIso());
      result.sent += 1;
    } catch {
      if (attempts >= MAX_OUTBOX_ATTEMPTS) {
        await markOutbox(ctx.db, item.id, 'failed', attempts, nowIso());
        result.failed += 1;
      } else {
        await markOutbox(
          ctx.db,
          item.id,
          'pending',
          attempts,
          nextAttemptAt(attempts)
        );
        result.retrying += 1;
      }
    }
  }

  return result;
}
