import { useCallback, useEffect, useRef, useState } from 'react';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, StyleSheet, Text, View } from 'react-native';
import {
  Button,
  Card,
  Choice,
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
import { AppHeader, BottomTabs } from '../../components/AppHeader';
import { CopyRow } from '../../components/CopyRow';
import { useSession } from '../../lib/session/SessionProvider';
import { getExecutor } from '../../lib/storage/db';
import {
  getAgreement,
  getOrder,
  getTradeByOrder,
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
import { shortId } from '../../lib/trade/ids';
import type { Order } from '../../lib/validation/schemas';
import { errorMessage } from '../../lib/errors';
import {
  hasRatedTrade,
  markTradeRated,
  summarizeRatingEvents,
  type RatingOutcome,
  type RatingSummary,
} from '../../lib/reputation';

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
    connectionError,
    reconnectArkade,
    syncError,
  } = useSession();
  const [order, setOrder] = useState<Order | null>(null);
  const [trade, setTrade] = useState<TradeRow | null>(null);
  const [agreement, setAgreement] = useState<StoredAgreement | null>(null);
  // Se deja vacío a propósito: cada parte pega la dirección de la billetera
  // donde quiere recibir los sats, sea la de esta app u otra externa.
  const [payoutAddress, setPayoutAddress] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [rated, setRated] = useState(false);
  const [reputation, setReputation] = useState<RatingSummary | null>(null);
  const [reputationBusy, setReputationBusy] = useState(false);
  const [ratingValue, setRatingValue] = useState('');
  const [ratingBusy, setRatingBusy] = useState(false);

  // Contraparte cuya reputación se muestra: el otro lado del comercio o, si
  // aún no hay comercio, el maker de una orden ajena.
  const ratingTarget = wallet
    ? trade
      ? trade.satsSellerPubkey === wallet.nostr.pubkey
        ? trade.fiatBuyerPubkey
        : trade.satsSellerPubkey
      : order && order.makerPubkey !== wallet.nostr.pubkey
        ? order.makerPubkey
        : null
    : null;

  const tradeId = trade?.id;
  const tradeStatus = trade?.status;
  const terminal = tradeStatus ? isTerminal(tradeStatus) : false;
  // El taker (quien no publicó la orden) espera los términos del maker.
  const waitingForTerms =
    tradeStatus === 'taken' &&
    !agreement &&
    Boolean(order) &&
    order?.makerPubkey !== wallet?.nostr.pubkey;

  const orderRef = useRef<Order | null>(null);
  const tradeRef = useRef<TradeRow | null>(null);
  const takeRetries = useRef(0);
  const retryTradeId = useRef<string | null>(null);
  useEffect(() => {
    orderRef.current = order;
    tradeRef.current = trade;
    if (retryTradeId.current !== (trade?.id ?? null)) {
      retryTradeId.current = trade?.id ?? null;
      takeRetries.current = 0;
    }
  }, [order, trade]);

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
      setRated(await hasRatedTrade(db, currentTrade.id));
    } else {
      setAgreement(null);
      setRated(false);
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

  // Mientras la pantalla esté abierta, los DM y el índice pueden cambiar el
  // estado por detrás. Se refresca siempre, incluso antes de que exista la fila
  // del comercio: el maker no tiene trade hasta que llega el `take`.
  useEffect(() => {
    if (sessionStatus !== 'unlocked' || terminal) return;
    const timer = setInterval(() => {
      load().catch(() => undefined);
    }, 2500);
    return () => clearInterval(timer);
  }, [sessionStatus, terminal, load]);

  const buildContext = useCallback(async (): Promise<TradeContext | null> => {
    if (!wallet || !nostr) {
      setError('La sesión todavía no está lista.');
      return null;
    }
    if (!arkade) {
      setError(
        connectionError
          ? 'Sin conexión con el operador de mutinynet.'
          : 'Conectando con el operador de mutinynet…'
      );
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
  }, [wallet, nostr, arkade, address, settings, connectionError]);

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

  // El taker reenvía su solicitud mientras espera los términos. Si un DM se
  // perdió o el maker estaba desconectado, el reintento vuelve a arrancar el
  // flujo sin que el usuario tenga que hacer nada. El procesamiento en el
  // maker es idempotente, así que los duplicados no mueven fondos.
  useEffect(() => {
    if (sessionStatus !== 'unlocked' || !waitingForTerms) return;
    if (takeRetries.current >= 8) return;
    let cancelled = false;
    const resend = async () => {
      const currentOrder = orderRef.current;
      const currentTrade = tradeRef.current;
      if (!currentOrder || !currentTrade || takeRetries.current >= 8) return;
      try {
        const ctx = await buildContext();
        if (!ctx) return;
        takeRetries.current += 1;
        await startTake(
          ctx,
          currentOrder,
          currentTrade.buyerPayoutAddress ?? ctx.address
        );
        if (!cancelled) await load();
      } catch {
        // El botón manual "Reenviar solicitud" muestra el motivo.
      }
    };
    const timer = setInterval(() => void resend(), 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sessionStatus, waitingForTerms, buildContext, load]);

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

  const onExplainFunding = () => {
    if (!agreement) return;
    Alert.alert(
      'Fondear escrow',
      `Envía exactamente ${agreement.agreement.sats.toLocaleString()} sats desde tu billetera externa a la dirección del escrow, que está arriba. Esta app no mueve tus sats: solo comprueba el índice.\n\nCuando el envío aparezca, pulsa COMPROBAR FONDEO.`,
      [{ text: 'Entendido' }]
    );
  };

  const onCheckFunding = () =>
    runAction(async ctx => {
      if (!trade) return;
      await checkFunding(ctx, trade.id);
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

  const loadReputation = useCallback(async () => {
    if (!ratingTarget || !nostr) {
      setReputation(null);
      return;
    }
    setReputationBusy(true);
    try {
      const events = await nostr.fetchRatings(ratingTarget);
      setReputation(summarizeRatingEvents(events, ratingTarget));
    } catch {
      // Los relays pueden no responder; la reputación es opcional.
      setReputation(null);
    } finally {
      setReputationBusy(false);
    }
  }, [ratingTarget, nostr]);

  useFocusEffect(
    useCallback(() => {
      void loadReputation();
    }, [loadReputation])
  );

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

  // Solo se valora un comercio terminal que dejó un txid verificable. Un
  // comercio cancelado antes de fondear no tiene evidencia y no se valora.
  const ratingTxid =
    trade?.fundingTxid ?? trade?.releaseTxid ?? trade?.cancelTxid ?? null;
  const ratingOutcome: RatingOutcome | null =
    trade?.status === 'released'
      ? 'released'
      : trade?.status === 'refunded'
        ? 'refunded'
        : trade?.status === 'cancelled'
          ? 'cancelled'
          : null;
  const canRate = Boolean(
    trade && terminal && ratingTarget && ratingTxid && ratingOutcome && !rated
  );

  const onSendRating = async () => {
    if (!trade || !nostr || !ratingTarget || !ratingTxid || !ratingOutcome) {
      return;
    }
    const value = Number(ratingValue);
    if (!Number.isInteger(value) || value < 1 || value > 5) {
      setError('Elige una valoración de 1 a 5.');
      return;
    }
    setRatingBusy(true);
    setError('');
    try {
      await nostr.publishRating({
        tradeId: trade.id,
        rateePubkey: ratingTarget,
        rating: value,
        role: isSeller ? 'seller' : 'buyer',
        outcome: ratingOutcome,
        txid: ratingTxid,
      });
      const db = await getExecutor();
      await markTradeRated(db, trade.id);
      setRated(true);
      setRatingValue('');
      await loadReputation();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setRatingBusy(false);
    }
  };

  return (
    <Screen header={<AppHeader active="operations" />} footer={<BottomTabs active="operations" />}>
      <Title>Comercio</Title>
      <Subtitle>
        {mine
          ? 'Tu orden. Cuando alguien la tome, este dispositivo responderá con los términos.'
          : 'Vas a tomar esta orden. Primero se derivan los términos del escrow; todavía no se mueve ningún sat.'}
      </Subtitle>
      <TestnetBanner />

      {!arkade ? (
        <Card>
          {connectionError ? (
            <>
              <ErrorText>
                Sin conexión con el operador: {connectionError}.
              </ErrorText>
              <Button
                label="Reintentar conexión"
                variant="secondary"
                onPress={() => void reconnectArkade()}
              />
            </>
          ) : (
            <Muted>Conectando con el operador de mutinynet…</Muted>
          )}
        </Card>
      ) : null}

      {syncError ? (
        <ErrorText>Aviso de la contraparte: {syncError}</ErrorText>
      ) : null}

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
          <Row>
            <Text style={styles.side}>Estado</Text>
            <View style={styles.grow} />
            <Text style={styles.status}>{STATUS_LABELS[trade.status]}</Text>
          </Row>
          {agreement ? (
            <>
              <CopyRow label="Escrow (fondea aquí)" value={agreement.address} />
              <CopyRow
                label="Vendedor (reembolso)"
                value={agreement.agreement.sellerPayoutAddress}
              />
              <CopyRow
                label="Comprador (cobro)"
                value={agreement.agreement.buyerPayoutAddress}
              />
            </>
          ) : waitingForTerms ? (
            <Muted>
              Esperando que la contraparte envíe los términos del escrow. La
              solicitud se reenvía sola si el mensaje se pierde.
            </Muted>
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

      {trade &&
      (trade.fundingTxid || trade.releaseTxid || trade.cancelTxid) ? (
        <Card>
          <Label>Comprobantes</Label>
          {trade.fundingTxid ? (
            <CopyRow label="Fondeo del escrow" value={trade.fundingTxid} />
          ) : null}
          {trade.releaseTxid ? (
            <CopyRow label="Liberación" value={trade.releaseTxid} />
          ) : null}
          {trade.cancelTxid ? (
            <CopyRow label="Cancelación" value={trade.cancelTxid} />
          ) : null}
          <Muted>
            Abre el txid en el explorador de mutinynet para verificar el gasto.
          </Muted>
        </Card>
      ) : null}

      {ratingTarget && ratingTarget !== wallet.nostr.pubkey ? (
        <Card>
          <Label>Reputación de la contraparte</Label>
          {reputationBusy ? (
            <Muted>Cargando valoraciones…</Muted>
          ) : reputation && reputation.count > 0 ? (
            <>
              <Text style={styles.ratingScore}>
                {reputation.average.toFixed(1)} / 5
              </Text>
              <Muted>
                {reputation.count}{' '}
                {reputation.count === 1 ? 'valoración' : 'valoraciones'} ·{' '}
                {reputation.counterparties}{' '}
                {reputation.counterparties === 1
                  ? 'contraparte'
                  : 'contrapartes'}
              </Muted>
            </>
          ) : (
            <Muted>Sin valoraciones todavía.</Muted>
          )}
          <Muted>
            Orientativa: no sustituye al escrow ni garantiza el pago fiat.
          </Muted>

          {canRate ? (
            <>
              <Label>Valora este comercio (1–5)</Label>
              <Choice
                options={[
                  { value: '1', label: '1' },
                  { value: '2', label: '2' },
                  { value: '3', label: '3' },
                  { value: '4', label: '4' },
                  { value: '5', label: '5' },
                ]}
                value={ratingValue}
                onChange={setRatingValue}
              />
              <Button
                label={ratingBusy ? 'Enviando…' : 'ENVIAR VALORACIÓN'}
                variant="secondary"
                onPress={() => void onSendRating()}
                disabled={ratingBusy || ratingValue === ''}
              />
            </>
          ) : rated ? (
            <Muted>Ya valoraste este comercio.</Muted>
          ) : null}
        </Card>
      ) : null}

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
            Pega la dirección de la billetera donde quieres recibir los sats.
            Puede ser externa. No se publica en Nostr; viaja cifrada en los
            términos.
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

      {trade && agreement && trade.status === 'escrow_derived' && isSeller ? (
        <>
          <Button
            label="FONDEAR ESCROW"
            onPress={onExplainFunding}
            disabled={busy}
          />
          <Button
            label={busy ? 'Comprobando…' : 'COMPROBAR FONDEO'}
            variant="secondary"
            onPress={onCheckFunding}
            disabled={busy}
          />
          <Button
            label="CANCELAR"
            variant="danger"
            onPress={onAbortTrade}
            disabled={busy}
          />
        </>
      ) : null}

      {trade && agreement && trade.status === 'escrow_derived' && !isSeller ? (
        <>
          <Muted>
            Esperando que el vendedor de sats fondee el escrow. La app lo detecta
            automáticamente; si no aparece, pulsa COMPROBAR FONDEO.
          </Muted>
          <Button
            label={busy ? 'Comprobando…' : 'COMPROBAR FONDEO'}
            variant="secondary"
            onPress={onCheckFunding}
            disabled={busy}
          />
          <Button
            label="CANCELAR"
            variant="danger"
            onPress={onAbortTrade}
            disabled={busy}
          />
        </>
      ) : null}

      {trade && agreement && !isSeller && trade.status === 'funded' ? (
        <Button
          label={busy ? 'Avisando…' : 'FIAT ENVIADO'}
          onPress={onFiatSent}
          disabled={busy}
        />
      ) : null}

      {trade &&
      agreement &&
      isSeller &&
      (trade.status === 'funded' || trade.status === 'fiat_sent') ? (
        <>
          <Button
            label={busy ? 'Liberando…' : 'LIBERAR SATS'}
            onPress={onRelease}
            disabled={busy}
          />
          {cancelReady ? (
            <Button
              label={busy ? 'Cancelando…' : 'CANCELAR Y RECUPERAR'}
              variant="danger"
              onPress={onRefundEscrow}
              disabled={busy}
            />
          ) : (
            <Muted>
              {terminal
                ? 'Comercio finalizado: el timeout ya no corre.'
                : timeout?.label ??
                  'El reembolso se habilita cuando el emulador acepte el timeout.'}
            </Muted>
          )}
        </>
      ) : null}

      {terminal ? (
        <Muted>
          Comercio terminado ({STATUS_LABELS[tradeStatus as TradeRow['status']]}).
          Ya no cuenta el tiempo ni admite acciones.
        </Muted>
      ) : null}

      {mine && !trade && order.status === 'pending' ? (
        <Button
          label="RETIRAR OFERTA"
          variant="danger"
          onPress={onCancelOffer}
          disabled={busy}
        />
      ) : null}

      {trade &&
      !terminal &&
      !trade.fundingTxid &&
      (tradeStatus === 'created' || tradeStatus === 'taken') ? (
        <Button
          label="CANCELAR"
          variant="danger"
          onPress={onAbortTrade}
          disabled={busy}
        />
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
      <Button
        label="Volver al libro"
        variant="secondary"
        onPress={() => router.replace('/')}
      />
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
  ratingScore: { color: colors.text, fontSize: 20, fontWeight: '700' },
});
