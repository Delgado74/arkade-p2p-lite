/**
 * Chat privado del comercio (US3.1).
 *
 * Los datos de pago viajan dentro de un rumor NIP-17, cifrado de extremo a
 * extremo entre las dos partes. El relay no puede leerlos y la app no los
 * escribe en logs. El mensaje no mueve estado ni fondos.
 */
import {
  chatBodySchema,
  tradeEnvelopeSchema,
  type TradeEnvelope,
} from '../validation/schemas';
import { getTrade, type TradeRow } from '../storage/repositories';
import type { TradeContext } from './context';

export type ChatMessage = {
  eventId: string;
  authorPubkey: string;
  text: string;
  createdAt: string;
};

export function buildChatEnvelope(
  trade: TradeRow,
  from: string,
  text: string
): TradeEnvelope {
  return tradeEnvelopeSchema.parse({
    v: 1,
    type: 'trade',
    tradeId: trade.id,
    orderId: trade.orderId,
    from,
    body: chatBodySchema.parse({
      type: 'chat',
      tradeId: trade.id,
      text,
    }),
  });
}

const assertParty = (trade: TradeRow, pubkey: string): void => {
  if (pubkey !== trade.satsSellerPubkey && pubkey !== trade.fiatBuyerPubkey) {
    throw new Error('No participas en este comercio.');
  }
};

/** Envía un mensaje privado a la contraparte. */
export async function sendChatMessage(
  ctx: TradeContext,
  tradeId: string,
  text: string
): Promise<TradeRow> {
  const trade = await getTrade(ctx.db, tradeId);
  if (!trade) throw new Error('Comercio desconocido.');
  const self = ctx.wallet.nostr.pubkey;
  assertParty(trade, self);

  const recipient =
    self === trade.satsSellerPubkey
      ? trade.fiatBuyerPubkey
      : trade.satsSellerPubkey;
  const envelope = buildChatEnvelope(trade, self, text);
  await ctx.nostr.sendDirectMessage(recipient, envelope);
  return trade;
}

/**
 * Valida un mensaje entrante. El contenido ya se guardó en `messages` antes de
 * llegar aquí; este paso solo comprueba autor, comercio y forma.
 */
export function handleChatEnvelope(
  envelope: TradeEnvelope,
  body: ReturnType<typeof chatBodySchema.parse>,
  trade: TradeRow
): TradeRow {
  assertParty(trade, envelope.from);
  if (body.tradeId !== trade.id) {
    throw new Error('El mensaje no corresponde a este comercio.');
  }
  return trade;
}

/** Extrae el texto de un mensaje almacenado; `null` si no es chat. */
export function chatTextFromStored(content: string): string | null {
  try {
    const parsed: unknown = JSON.parse(content);
    if (!parsed || typeof parsed !== 'object') return null;
    const envelope = parsed as {
      type?: unknown;
      body?: { type?: unknown; text?: unknown };
    };
    if (envelope.type !== 'trade' || envelope.body?.type !== 'chat') {
      return null;
    }
    const result = chatBodySchema.safeParse(envelope.body);
    return result.success ? result.data.text : null;
  } catch {
    return null;
  }
}
