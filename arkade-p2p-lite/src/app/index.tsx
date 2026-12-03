import { useCallback, useEffect, useRef, useState } from 'react';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  Button,
  Card,
  Choice,
  ErrorText,
  Loading,
  Muted,
  Row,
  Screen,
  Title,
  colors,
} from '../components/ui';
import { TestnetBanner } from '../components/TestnetBanner';
import { useSession } from '../lib/session/SessionProvider';
import { getExecutor } from '../lib/storage/db';
import {
  listOrders,
  listTrades,
  type TradeRow,
} from '../lib/storage/repositories';
import { ingestOrderEvents } from '../lib/trade/orders';
import type { Currency, Order, Side } from '../lib/validation/schemas';
import { shortId } from '../lib/trade/ids';
import { isTerminal } from '../lib/trade/state';
import { errorMessage } from '../lib/errors';

type SideFilter = 'all' | Side;
type CurrencyFilter = 'all' | Currency;

const SIDES = [
  { value: 'all' as const, label: 'Todas' },
  { value: 'sell' as const, label: 'Venden' },
  { value: 'buy' as const, label: 'Compran' },
];

const TRADE_STATUS_LABELS: Record<TradeRow['status'], string> = {
  created: 'Invitación',
  taken: 'Tomada',
  escrow_derived: 'Escrow listo',
  funded: 'Fondeado',
  fiat_sent: 'Fiat enviado',
  released: 'Liberado',
  refunded: 'Reembolsado',
  cancelled: 'Cancelado',
};

const CURRENCIES = [
  { value: 'all' as const, label: 'Todas' },
  { value: 'CUP' as const, label: 'CUP' },
  { value: 'USD' as const, label: 'USD' },
  { value: 'EUR' as const, label: 'EUR' },
];

export default function OrderBookScreen() {
  const router = useRouter();
  const {
    status,
    hasWallet,
    wallet,
    nostr,
    address,
    connectionError,
    lock,
  } = useSession();
  const [orders, setOrders] = useState<Order[]>([]);
  const [trades, setTrades] = useState<TradeRow[]>([]);
  const [sideFilter, setSideFilter] = useState<SideFilter>('all');
  const [currencyFilter, setCurrencyFilter] = useState<CurrencyFilter>('all');
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const events = useRef(new Map<string, unknown>());

  const refresh = useCallback(async () => {
    const db = await getExecutor();
    const stored = await listOrders(db, {
      status: 'pending',
      currency: currencyFilter === 'all' ? undefined : currencyFilter,
      limit: 200,
    });
    const now = Math.floor(Date.now() / 1000);
    setOrders(stored.filter(order => order.expiresAt > now));
    // Solo los comercios vivos: los terminales desaparecen del libro.
    const active = (await listTrades(db)).filter(
      trade => !isTerminal(trade.status)
    );
    setTrades(active.slice(0, 10));
  }, [currencyFilter]);

  useFocusEffect(
    useCallback(() => {
      if (status !== 'unlocked') return;
      refresh().catch(caught => setError(errorMessage(caught)));
    }, [status, refresh])
  );

  useEffect(() => {
    if (status !== 'unlocked' || !nostr) return;
    let active = true;

    const ingest = async () => {
      try {
        const db = await getExecutor();
        await ingestOrderEvents(db, [...events.current.values()]);
        if (active) await refresh();
      } catch (caught) {
        if (active) setError(errorMessage(caught));
      }
    };

    const subscription = nostr.subscribeOrders(event => {
      const dTag = event.tags.find(tag => tag[0] === 'd')?.[1];
      if (!dTag) return;
      const previous = events.current.get(dTag) as
        | { created_at?: number }
        | undefined;
      if (previous && (previous.created_at ?? 0) >= event.created_at) return;
      events.current.set(dTag, event);
      ingest().catch(() => undefined);
    });

    return () => {
      active = false;
      subscription.close();
    };
  }, [status, nostr, refresh]);

  const onRefresh = async () => {
    setRefreshing(true);
    setError('');
    try {
      await refresh();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setRefreshing(false);
    }
  };

  if (status === 'loading') return <Loading />;
  if (status === 'locked') {
    return <Redirect href={hasWallet ? '/unlock' : '/welcome'} />;
  }

  const visible = orders.filter(
    order => sideFilter === 'all' || order.side === sideFilter
  );

  return (
    <Screen>
      <Row>
        <View style={styles.grow}>
          <Title>Órdenes</Title>
          <Muted>
            {wallet ? `Nostr ${shortId(wallet.nostr.pubkey, 12)}` : ''}
          </Muted>
        </View>
        <Button label="Ajustes" variant="secondary" onPress={() => router.push('/settings')} />
      </Row>

      <TestnetBanner />

      {address ? (
        <Card>
          <Text style={styles.label}>Tu dirección Arkade</Text>
          <Text style={styles.address} numberOfLines={2} selectable>
            {address}
          </Text>
        </Card>
      ) : null}

      {error ? <ErrorText>{error}</ErrorText> : null}

      {connectionError ? (
        <ErrorText>
          Sin conexión con el operador: {connectionError}. Puedes seguir viendo
          órdenes guardadas.
        </ErrorText>
      ) : null}

      <Row>
        <View style={styles.grow}>
          <Button label="Publicar orden" onPress={() => router.push('/order/new')} />
        </View>
      </Row>
      <Row>
        <View style={styles.grow}>
          <Button
            label="Mensajes"
            variant="secondary"
            onPress={() => router.push('/messages')}
          />
        </View>
      </Row>

      {trades.length > 0 ? (
        <Card>
          <Text style={styles.label}>Tus comercios</Text>
          {trades.map(trade => (
            <Pressable
              key={trade.id}
              style={styles.tradeRow}
              onPress={() => router.push(`/trade/${trade.orderId}`)}
            >
              <View style={styles.grow}>
                <Text style={styles.sats}>
                  {trade.sats.toLocaleString()} sats · {trade.fiatAmount}{' '}
                  {trade.currency}
                </Text>
                <Text style={styles.meta}>
                  {TRADE_STATUS_LABELS[trade.status]} ·{' '}
                  {trade.status === 'released' ||
                  trade.status === 'refunded'
                    ? new Date(trade.updatedAt).toLocaleDateString()
                    : trade.status === 'funded' || trade.status === 'fiat_sent'
                      ? 'abre para liberar o cancelar'
                      : 'abre para continuar'}
                </Text>
              </View>
            </Pressable>
          ))}
        </Card>
      ) : null}

      <Choice options={SIDES} value={sideFilter} onChange={setSideFilter} />
      <Choice options={CURRENCIES} value={currencyFilter} onChange={setCurrencyFilter} />

      {visible.length === 0 ? (
        <Card>
          <Text style={styles.empty}>No hay órdenes pendientes.</Text>
          <Muted>
            Publica la primera o espera a que llegue un evento de los relays.
          </Muted>
        </Card>
      ) : (
        visible.map(order => {
          const mine = order.makerPubkey === wallet?.nostr.pubkey;
          return (
            <Pressable
              key={order.id}
              style={styles.order}
              onPress={() => router.push(`/trade/${order.id}`)}
            >
              <View style={styles.orderHeader}>
                <Text style={styles.side}>
                  {order.side === 'sell' ? 'Vende sats' : 'Compra sats'}
                </Text>
                <Text style={styles.amount}>
                  {order.fiatAmount} {order.currency}
                </Text>
              </View>
              <Text style={styles.sats}>{order.sats.toLocaleString()} sats</Text>
              <Text style={styles.method}>Pago: {order.paymentMethod}</Text>
              <Text style={styles.meta}>
                Expira {new Date(order.expiresAt * 1000).toLocaleString()}
                {mine ? ' · tu orden' : ''}
              </Text>
            </Pressable>
          );
        })
      )}

      <Button
        label={refreshing ? 'Actualizando…' : 'Actualizar libro'}
        variant="secondary"
        onPress={onRefresh}
        disabled={refreshing}
      />
      <Button
        label="Bloquear billetera"
        variant="danger"
        onPress={() => {
          lock();
          router.replace('/unlock');
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  label: { color: colors.muted, fontSize: 12, textTransform: 'uppercase' },
  address: { color: colors.text, fontSize: 12, lineHeight: 17 },
  empty: { color: colors.text, fontSize: 14 },
  order: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 4,
  },
  orderHeader: { flexDirection: 'row', justifyContent: 'space-between' },
  side: { color: colors.accent, fontWeight: '700', fontSize: 14 },
  amount: { color: colors.text, fontWeight: '700', fontSize: 15 },
  sats: { color: colors.text, fontSize: 18, fontWeight: '600' },
  method: { color: colors.muted, fontSize: 13 },
  meta: { color: colors.muted, fontSize: 11, marginTop: 4 },
  tradeRow: {
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
});
