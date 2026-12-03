import { useCallback, useEffect, useState } from 'react';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, StyleSheet, Text, View } from 'react-native';
import {
  Button,
  Card,
  ErrorText,
  Field,
  Label,
  Loading,
  Muted,
  Row,
  Screen,
  Subtitle,
  Title,
  colors,
} from '../../components/ui';
import { TestnetBanner } from '../../components/TestnetBanner';
import { useSession } from '../../lib/session/SessionProvider';
import { getExecutor } from '../../lib/storage/db';
import {
  getAgreement,
  getOrder,
  getTradeByOrder,
  listMessages,
  type StoredAgreement,
  type TradeRow,
} from '../../lib/storage/repositories';
import { startTake, type TradeContext } from '../../lib/trade/take';
import { isTerminal } from '../../lib/trade/state';
import { checkFunding } from '../../lib/escrow/fund';
import { markFiatSent } from '../../lib/trade/fiatSent';
import { releaseEscrow } from '../../lib/escrow/release';
import { cancelEscrow } from '../../lib/escrow/cancel';
import { cancelOrder, cancelUnfundedTrade } from '../../lib/trade/abort';
import { timeoutView } from '../../lib/escrow/locktime';
import { escrowProgramHash } from '../../lib/escrow/provider';
import { chatTextFromStored, sendChatMessage } from '../../lib/trade/chat';
import { shortId } from '../../lib/trade/ids';
import type { Order } from '../../lib/validation/schemas';
import { errorMessage } from '../../lib/errors';

const STATUS_LABELS: Record<TradeRow['status'], string> = {
  created: 'Invitación creada',
  taken: 'Esperando términos',
  escrow_derived: 'Escrow derivado',
  funded: 'Escrow fondeado',
  fiat_sent: 'Fiat enviado',
  released: 'Liberado',
  refunded: 'Devuelto',
  cancelled: 'Cancelado',
};

type ChatView = {
  id: string;
  authorPubkey: string;
  text: string;
  createdAt: string;
};

export default function TradeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const {
    status: sessionStatus,
    hasWallet,
    wallet,
    nostr,
    arkade,
    address,
    settings,
  } = useSession();
  const [order, setOrder] = useState<Order | null>(null);
  const [trade, setTrade] = useState<TradeRow | null>(null);
  const [agreement, setAgreement] = useState<StoredAgreement | null>(null);
  const [messages, setMessages] = useState<ChatView[]>([]);
  // Se deja vacío a propósito: cada parte pega la dirección de la billetera
  // donde quiere recibir los sats, sea la de esta app u otra externa.
  const [payoutAddress, setPayoutAddress] = useState('');
  const [chatText, setChatText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const tradeId = trade?.id;
  const tradeStatus = trade?.status;
  const terminal = tradeStatus ? isTerminal(tradeStatus) : false;

  const load = useCallback(async () => {
    if (!id) return;
    const db = await getExecutor();
    const found = await getOrder(db, id);
    if (!found) throw new Error('Orden no encontrada en el dispositivo.');
    setOrder(found);
    const currentTrade = await getTradeByOrder(db, found.id);
    setTrade(currentTrade);
    if (currentTrade) {
      setAgreement(await getAgreement(db, currentTrade.id));
      const stored = await listMessages(db, currentTrade.id);
      setMessages(
        stored.flatMap(item => {
          const text = chatTextFromStored(item.content);
          return text
            ? [
                {
                  id: item.eventId,
                  authorPubkey: item.authorPubkey,
                  text,
                  createdAt: item.createdAt,
                },
              ]
            : [];
        })
      );
    } else {
      setAgreement(null);
      setMessages([]);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      load().catch(caught => setError(errorMessage(caught)));
    }, [load])
  );

  // El reloj del timeout solo corre mientras el comercio esté vivo.
  useEffect(() => {
    if (terminal) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [terminal]);

  // Mientras el comercio no sea terminal, los DM y el índice pueden cambiar el
  // estado por detrás; se refresca desde SQLite sin volver a suscribirse.
  useEffect(() => {
    if (sessionStatus !== 'unlocked' || !tradeId || terminal) return;
    const timer = setInterval(() => {
      load().catch(() => undefined);
    }, 2500);
    return () => clearInterval(timer);
  }, [sessionStatus, tradeId, terminal, load]);

  const buildContext = useCallback(async (): Promise<TradeContext | null> => {
    if (!wallet || !nostr || !arkade) {
      setError('Necesitas conexión con el operador de mutinynet.');
      return null;
    }
    const db = await getExecutor();
    return {
      db,
      client: arkade.client,
      nostr,
      wallet,
      address,
      settings,
      arkadeWallet: arkade.wallet,
    };
  }, [wallet, nostr, arkade, address, settings]);

  // Comprueba el fondeo externo en segundo plano; ambos roles deben verlo
  // aunque el DM de aviso se pierda.
  useEffect(() => {
    if (sessionStatus !== 'unlocked' || !tradeId || !agreement) return;
    if (tradeStatus !== 'escrow_derived') return;
    if (!wallet || !nostr || !arkade) return;
    let cancelled = false;

    const attempt = async () => {
      try {
        const db = await getExecutor();
        await checkFunding(
          {
            db,
            client: arkade.client,
            nostr,
            wallet,
            address,
            settings,
            arkadeWallet: arkade.wallet,
          },
          tradeId
        );
        if (!cancelled) await load();
      } catch {
        // El índice puede tardar; el botón manual muestra el motivo.
      }
    };

    const first = setTimeout(() => void attempt(), 3000);
    const timer = setInterval(() => void attempt(), 10_000);
    return () => {
      cancelled = true;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [
    sessionStatus,
    tradeId,
    tradeStatus,
    agreement,
    wallet,
    nostr,
    arkade,
    address,
    settings,
    load,
  ]);

  const runAction = async (action: (ctx: TradeContext) => Promise<unknown>) => {
    setError('');
    setBusy(true);
    try {
      const ctx = await buildContext();
      if (!ctx) return;
      await action(ctx);
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const onTake = () =>
    runAction(async ctx => {
      if (!order) return;
      await startTake(ctx, order, payoutAddress);
    });

  const onCheckFunding = () =>
    runAction(async ctx => {
      if (!trade) return;
      await checkFunding(ctx, trade.id);
    });

  const onSendChat = () =>
    runAction(async ctx => {
      if (!trade) return;
      if (!chatText.trim()) throw new Error('Escribe un mensaje.');
      await sendChatMessage(ctx, trade.id, chatText);
      setChatText('');
    });

  const onFiatSent = () =>
    runAction(async ctx => {
      if (!trade) return;
      await markFiatSent(ctx, trade.id);
    });

  const onRelease = () =>
    runAction(async ctx => {
      if (!trade) return;
      await releaseEscrow(ctx, trade.id);
    });

  const onRefundEscrow = () =>
    runAction(async ctx => {
      if (!trade) return;
      await cancelEscrow(ctx, trade.id);
    });

  const confirm = (
    title: string,
    message: string,
    action: () => Promise<void>
  ) =>
    Alert.alert(title, message, [
      { text: 'No', style: 'cancel' },
      {
        text: 'Sí, cancelar',
        style: 'destructive',
        onPress: () => void action(),
      },
    ]);

  const onCancelOffer = () => {
    if (!order) return;
    confirm(
      'Retirar oferta',
      'Desaparecerá del libro y nadie más podrá tomarla. Si ya te la tomaron, cancela el comercio.',
      () =>
        runAction(async ctx => {
          await cancelOrder(ctx, order.id);
        })
    );
  };

  const onAbortTrade = () => {
    if (!trade) return;
    confirm(
      'Cancelar comercio',
      'Todavía no hay sats en el escrow, así que nadie pierde fondos. La contraparte recibirá el aviso.',
      () =>
        runAction(async ctx => {
          await cancelUnfundedTrade(ctx, trade.id);
        })
    );
  };

  if (sessionStatus === 'loading') return <Loading />;
  if (sessionStatus === 'locked') {
    return <Redirect href={hasWallet ? '/unlock' : '/welcome'} />;
  }
  if (!order || !wallet) {
    return (
      <Screen>
        <Title>Comercio</Title>
        {error ? <ErrorText>{error}</ErrorText> : <Muted>Cargando…</Muted>}
        <Button label="Volver" variant="secondary" onPress={() => router.back()} />
      </Screen>
    );
  }

  const mine = order.makerPubkey === wallet.nostr.pubkey;
  const isSeller = trade
    ? trade.satsSellerPubkey === wallet.nostr.pubkey
    : mine
      ? order.side === 'sell'
      : order.side === 'buy';
  const counterparty = trade
    ? isSeller
      ? trade.fiatBuyerPubkey
      : trade.satsSellerPubkey
    : mine
      ? '—'
      : order.makerPubkey;
  const nowSeconds = Math.floor(now / 1000);
  const timeout = agreement
    ? timeoutView(agreement.agreement.timeoutAt, nowSeconds)
    : null;
  const cancelReady =
    isSeller &&
    (trade?.status === 'funded' || trade?.status === 'fiat_sent') &&
    timeout?.state === 'eligible';

  return (
    <Screen>
      <Title>Comercio</Title>
      <Subtitle>
        {mine
          ? 'Tu orden. Cuando alguien la tome, este dispositivo responderá con los términos.'
          : 'Vas a tomar esta orden. Primero se derivan los términos del escrow; todavía no se mueve ningún sat.'}
      </Subtitle>
      <TestnetBanner />

      <Card>
        <Row>
          <Text style={styles.side}>
            {order.side === 'sell' ? 'Venta de sats' : 'Compra de sats'}
          </Text>
          <View style={styles.grow} />
          <Text style={styles.status}>{order.status}</Text>
        </Row>
        <Text style={styles.amount}>
          {order.sats.toLocaleString()} sats · {order.fiatAmount} {order.currency}
        </Text>
        <Muted>Pago: {order.paymentMethod}</Muted>
        <Muted>Contraparte: {shortId(counterparty, 14)}</Muted>
        <Muted>
          Tú {isSeller ? 'vendes' : 'compras'} sats en este comercio.
        </Muted>
      </Card>

      {trade ? (
        <Card>
          <Label>Estado del comercio</Label>
          <Text style={styles.status}>{STATUS_LABELS[trade.status]}</Text>
          {agreement ? (
            <>
              <Label>Dirección del escrow</Label>
              <Text style={styles.mono} selectable>
                {agreement.address}
              </Text>
              <Label>Hash de parámetros</Label>
              <Text style={styles.mono} selectable>
                {agreement.parametersHash}
              </Text>
              <Label>Hash del programa</Label>
              <Text style={styles.mono} selectable>
                {agreement.agreement.programHash || escrowProgramHash()}
              </Text>
              <Label>Timeout</Label>
              <Text style={styles.text}>
                {new Date(agreement.agreement.timeoutAt * 1000).toLocaleString()}
              </Text>
              <Muted>
                {terminal
                  ? 'Comercio finalizado: el timeout ya no corre.'
                  : timeout?.label}
              </Muted>
              <Label>Reembolso al vendedor</Label>
              <Text style={styles.mono} selectable>
                {agreement.agreement.sellerPayoutAddress}
              </Text>
              <Label>Cobro del comprador</Label>
              <Text style={styles.mono} selectable>
                {agreement.agreement.buyerPayoutAddress}
              </Text>
              {trade.status === 'escrow_derived' ? (
                <Muted>
                  {isSeller
                    ? `Envía exactamente ${agreement.agreement.sats.toLocaleString()} sats a la dirección del escrow desde tu billetera externa. Esta app no fondea por ti; solo comprueba el índice.`
                    : 'El vendedor de sats debe enviar los sats desde su billetera externa. La app comprobará el índice automáticamente.'}
                </Muted>
              ) : trade.status === 'funded' ? (
                <Muted>
                  El escrow está fondeado y verificado. El comprador de fiat paga
                  fuera de la app y luego avisa aquí.
                </Muted>
              ) : trade.status === 'fiat_sent' ? (
                <Muted>
                  El comprador dice que pagó. El vendedor debe comprobarlo antes
                  de liberar; el aviso no prueba el pago.
                </Muted>
              ) : trade.status === 'released' ? (
                <Muted>El escrow se liberó al comprador.</Muted>
              ) : (
                <Muted>
                  Esperando que la otra parte procese los términos. Mantén la app
                  abierta y desbloqueada.
                </Muted>
              )}
              {trade.fundingTxid ? (
                <>
                  <Label>Txid de fondeo</Label>
                  <Text style={styles.mono} selectable>
                    {trade.fundingTxid}
                  </Text>
                </>
              ) : null}
              {trade.releaseTxid ? (
                <>
                  <Label>Txid de liberación</Label>
                  <Text style={styles.mono} selectable>
                    {trade.releaseTxid}
                  </Text>
                </>
              ) : null}
            </>
          ) : (
            <Muted>Derivando el acuerdo…</Muted>
          )}
        </Card>
      ) : (
        <Card>
          <Label>Sin comercio todavía</Label>
          <Muted>
            {mine
              ? 'Esperando a que un taker envíe su identidad Arkade por DM.'
              : 'Toma la orden para enviar tu identidad Arkade y recibir los términos.'}
          </Muted>
        </Card>
      )}

      {!mine &&
      (order.status === 'pending' ||
        (trade && !agreement && trade.status === 'taken')) ? (
        <>
          <Label>
            {isSeller
              ? 'Dirección de reembolso (tark1…)'
              : 'Dirección donde recibirás los sats (tark1…)'}
          </Label>
          <Field
            value={payoutAddress}
            onChangeText={setPayoutAddress}
            placeholder="tark1…"
          />
          <Muted>
            Puede ser una billetera externa. No se publica en Nostr; viaja cifrada
            en los términos.
          </Muted>
          <Button
            label={
              busy
                ? 'Enviando…'
                : trade
                  ? 'Reenviar solicitud al maker'
                  : 'Tomar orden'
            }
            onPress={onTake}
            disabled={busy}
          />
        </>
      ) : null}

      {trade && agreement && trade.status === 'escrow_derived' ? (
        <Button
          label={busy ? 'Comprobando…' : 'Ya fondeé: comprobar escrow'}
          onPress={onCheckFunding}
          disabled={busy}
        />
      ) : null}

      {trade && agreement && !isSeller && trade.status === 'funded' ? (
        <Button
          label={busy ? 'Avisando…' : 'He pagado el fiat'}
          onPress={onFiatSent}
          disabled={busy}
        />
      ) : null}

      {trade &&
      agreement &&
      isSeller &&
      (trade.status === 'funded' || trade.status === 'fiat_sent') ? (
        <Button
          label={busy ? 'Liberando…' : 'Liberar sats al comprador'}
          onPress={onRelease}
          disabled={busy}
        />
      ) : null}

      {trade &&
      agreement &&
      isSeller &&
      (trade.status === 'funded' || trade.status === 'fiat_sent') ? (
        cancelReady ? (
          <Button
            label={busy ? 'Cancelando…' : 'Cancelar y recuperar sats'}
            variant="secondary"
            onPress={onRefundEscrow}
            disabled={busy}
          />
        ) : (
          <Muted>
            El cancel se habilita cuando el timeout sea aceptado por el
            emulador, con un minuto de margen.
          </Muted>
        )
      ) : null}

      {mine && !trade && order.status === 'pending' ? (
        <Button
          label="Retirar oferta del libro"
          variant="danger"
          onPress={onCancelOffer}
          disabled={busy}
        />
      ) : null}

      {trade &&
      !terminal &&
      !trade.fundingTxid &&
      (tradeStatus === 'created' ||
        tradeStatus === 'taken' ||
        tradeStatus === 'escrow_derived') ? (
        <Button
          label="Cancelar comercio (sin fondear)"
          variant="danger"
          onPress={onAbortTrade}
          disabled={busy}
        />
      ) : null}

      {trade ? (
        <Card>
          <Label>Mensajes privados</Label>
          <Muted>
            Cifrados de extremo a extremo con NIP-17. Úsalos para acordar el pago
            fiat (tarjeta, teléfono, cuenta). Nunca envíes tu frase semilla.
          </Muted>
          {messages.length === 0 ? (
            <Muted>Aún no hay mensajes en este comercio.</Muted>
          ) : (
            messages.map(message => {
              const own = message.authorPubkey === wallet.nostr.pubkey;
              return (
                <View
                  key={message.id}
                  style={own ? styles.bubbleOwn : styles.bubble}
                >
                  <Text style={styles.bubbleAuthor}>
                    {own ? 'Tú' : 'Contraparte'} ·{' '}
                    {new Date(message.createdAt).toLocaleTimeString()}
                  </Text>
                  <Text style={styles.bubbleText} selectable>
                    {message.text}
                  </Text>
                </View>
              );
            })
          )}
          <Field
            value={chatText}
            onChangeText={setChatText}
            placeholder="Escribe un mensaje…"
            multiline
            maxLength={1000}
            style={styles.chatInput}
          />
          <Button
            label={busy ? 'Enviando…' : 'Enviar mensaje'}
            variant="secondary"
            onPress={onSendChat}
            disabled={busy || chatText.trim().length === 0}
          />
        </Card>
      ) : null}

      <Card>
        <Text style={styles.warnTitle}>Sin árbitro</Text>
        <Muted>
          El vendedor de sats controla la liberación. No pagues fiat hasta que el
          comprador y el vendedor hayan comparado la misma dirección de escrow y
          el vendedor haya fondeado. Después del timeout, liberar y cancelar
          compiten; gana el primer gasto aceptado por el operador.
        </Muted>
      </Card>

      <ErrorText>{error}</ErrorText>
      <Button label="Volver al libro" variant="secondary" onPress={() => router.back()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  side: { color: colors.accent, fontSize: 14, fontWeight: '700' },
  status: { color: colors.text, fontSize: 15, fontWeight: '600' },
  amount: { color: colors.text, fontSize: 18, fontWeight: '700' },
  text: { color: colors.text, fontSize: 14 },
  mono: { color: colors.text, fontSize: 11, lineHeight: 16 },
  warnTitle: { color: colors.danger, fontSize: 15, fontWeight: '700' },
  bubble: {
    backgroundColor: colors.cardAlt,
    borderRadius: 10,
    padding: 10,
    gap: 4,
    alignSelf: 'flex-start',
    maxWidth: '90%',
  },
  bubbleOwn: {
    backgroundColor: '#2B2308',
    borderRadius: 10,
    padding: 10,
    gap: 4,
    alignSelf: 'flex-end',
    maxWidth: '90%',
  },
  bubbleAuthor: { color: colors.muted, fontSize: 10 },
  bubbleText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  chatInput: { minHeight: 72, textAlignVertical: 'top' },
});
