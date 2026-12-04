import { useCallback, useState } from 'react';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  Button,
  Card,
  ErrorText,
  Loading,
  Muted,
  Screen,
  Subtitle,
  Title,
  colors,
} from '../components/ui';
import { AppHeader, BottomTabs } from '../components/AppHeader';
import { useSession } from '../lib/session/SessionProvider';
import { useTradeContext } from '../lib/useTradeContext';
import { getExecutor } from '../lib/storage/db';
import { listTrades, type TradeRow } from '../lib/storage/repositories';
import { cancelUnfundedTrade } from '../lib/trade/abort';
import { markFiatSent } from '../lib/trade/fiatSent';
import { isTerminal } from '../lib/trade/state';
import type { TradeContext } from '../lib/trade/context';
import { shortId } from '../lib/trade/ids';
import { errorMessage } from '../lib/errors';

const STATUS_LABELS: Record<TradeRow['status'], string> = {
  created: 'Invitación creada',
  taken: 'Tomada',
  escrow_derived: 'Falta fondear el escrow',
  funded: 'Escrow fondeado',
  fiat_sent: 'Fiat enviado',
  released: 'Liberado',
  refunded: 'Reembolsado',
  cancelled: 'Cancelado',
};

export default function OperationsScreen() {
  const router = useRouter();
  const { status, hasWallet, wallet } = useSession();
  const buildContext = useTradeContext();
  const [trades, setTrades] = useState<TradeRow[]>([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const db = await getExecutor();
    setTrades(await listTrades(db));
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (status !== 'unlocked') return;
      let active = true;
      const refresh = () => {
        load().catch(caught => {
          if (active) setError(errorMessage(caught));
        });
      };
      refresh();
      const timer = setInterval(refresh, 4000);
      return () => {
        active = false;
        clearInterval(timer);
      };
    }, [status, load])
  );

  const run = async (
    id: string,
    action: (ctx: TradeContext) => Promise<unknown>
  ) => {
    setError('');
    setBusyId(id);
    try {
      const ctx = await buildContext();
      if (!ctx) {
        setError('Necesitas conexión con el operador de mutinynet.');
        return;
      }
      await action(ctx);
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusyId(null);
    }
  };

  const confirmCancel = (trade: TradeRow) =>
    Alert.alert(
      'Cancelar comercio',
      'Todavía no hay sats en el escrow, así que nadie pierde fondos. La contraparte recibirá el aviso.',
      [
        { text: 'No', style: 'cancel' },
        {
          text: 'Sí, cancelar',
          style: 'destructive',
          onPress: () =>
            void run(trade.id, ctx => cancelUnfundedTrade(ctx, trade.id)),
        },
      ]
    );

  const onFiatSent = (trade: TradeRow) =>
    void run(trade.id, ctx => markFiatSent(ctx, trade.id));

  if (status === 'loading') return <Loading />;
  if (status === 'locked') {
    return <Redirect href={hasWallet ? '/unlock' : '/welcome'} />;
  }

  const active = trades.filter(trade => !isTerminal(trade.status));
  const finished = trades.filter(trade => isTerminal(trade.status)).slice(0, 10);

  const renderTrade = (trade: TradeRow) => {
    const mineAsSeller = trade.satsSellerPubkey === wallet?.nostr.pubkey;
    const counterparty = mineAsSeller
      ? trade.fiatBuyerPubkey
      : trade.satsSellerPubkey;
    const unfunded =
      !trade.fundingTxid &&
      (trade.status === 'created' ||
        trade.status === 'taken' ||
        trade.status === 'escrow_derived');
    const busy = busyId === trade.id;
    const terminal = isTerminal(trade.status);

    return (
      <Card key={trade.id}>
        <Pressable onPress={() => router.push(`/trade/${trade.orderId}`)}>
          <View style={styles.row}>
            <Text style={styles.side}>
              {mineAsSeller ? 'Vendes sats' : 'Compras sats'}
            </Text>
            <Text style={styles.status}>{STATUS_LABELS[trade.status]}</Text>
          </View>
          <Text style={styles.amount}>
            {trade.sats.toLocaleString()} sats · {trade.fiatAmount}{' '}
            {trade.currency}
          </Text>
          <Muted>Contraparte: {shortId(counterparty, 14)}</Muted>
          {terminal ? <Muted>{new Date(trade.updatedAt).toLocaleString()}</Muted> : null}
        </Pressable>

        {!terminal ? (
          <View style={styles.actions}>
            {mineAsSeller && trade.status === 'escrow_derived' ? (
              <Button
                label="FONDEAR ESCROW"
                onPress={() => router.push(`/trade/${trade.orderId}`)}
                disabled={busy}
              />
            ) : null}

            {!mineAsSeller &&
            (trade.status === 'funded' || trade.status === 'fiat_sent') ? (
              trade.status === 'funded' ? (
                <Button
                  label={busy ? 'Avisando…' : 'FIAT ENVIADO'}
                  onPress={() => onFiatSent(trade)}
                  disabled={busy}
                />
              ) : (
                <Muted>Esperando que el vendedor libere los sats.</Muted>
              )
            ) : null}

            {unfunded ? (
              <Button
                label="CANCELAR"
                variant="danger"
                onPress={() => confirmCancel(trade)}
                disabled={busy}
              />
            ) : null}

            {!unfunded ? (
              <Button
                label="ABRIR"
                variant="secondary"
                onPress={() => router.push(`/trade/${trade.orderId}`)}
                disabled={busy}
              />
            ) : null}
          </View>
        ) : null}
      </Card>
    );
  };

  return (
    <Screen header={<AppHeader active="operations" />} footer={<BottomTabs active="operations" />}>
      
      <Title>Operaciones</Title>
      <Subtitle>
        Tus comercios en curso y los últimos cerrados. Los botones cambian según
        tu papel: el vendedor de sats fondea y libera; el comprador avisa el pago
        fiat.
      </Subtitle>

      {error ? <ErrorText>{error}</ErrorText> : null}

      {trades.length === 0 ? (
        <Card>
          <Text style={styles.empty}>Todavía no tienes operaciones.</Text>
          <Muted>Toma una orden del libro o publica la tuya.</Muted>
        </Card>
      ) : (
        <>
          {active.map(renderTrade)}
          {finished.length > 0 ? (
            <Muted>Cerradas recientemente</Muted>
          ) : null}
          {finished.map(renderTrade)}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  side: { color: colors.accent, fontSize: 14, fontWeight: '700' },
  status: { color: colors.muted, fontSize: 11 },
  amount: { color: colors.text, fontSize: 17, fontWeight: '700' },
  actions: { gap: 8, marginTop: 6 },
  empty: { color: colors.text, fontSize: 14 },
});
