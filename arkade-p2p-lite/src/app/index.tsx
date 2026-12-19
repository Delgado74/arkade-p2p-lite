import { useCallback, useEffect, useRef, useState } from 'react';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  Button,
  Card,
  Choice,
  ErrorText,
  Loading,
  Muted,
  Screen,
  Title,
  colors,
} from '../components/ui';
import { AppHeader, BottomTabs } from '../components/AppHeader';
import { TestnetBanner } from '../components/TestnetBanner';
import { useSession } from '../lib/session/SessionProvider';
import { getExecutor } from '../lib/storage/db';
import { listOrders } from '../lib/storage/repositories';
import { ingestOrderEvents } from '../lib/trade/orders';
import type { Order, Side } from '../lib/validation/schemas';
import { errorMessage } from '../lib/errors';
import { mark } from '../lib/perf';

const SIDES = [
  { value: 'sell' as const, label: 'VENDEN' },
  { value: 'buy' as const, label: 'COMPRAN' },
];

export default function OrderBookScreen() {
  const router = useRouter();
  const {
    status,
    hasWallet,
    wallet,
    nostr,
    arkade,
    connectionError,
    reconnectArkade,
  } = useSession();
  const [orders, setOrders] = useState<Order[]>([]);
  const [sideFilter, setSideFilter] = useState<Side>('sell');
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const events = useRef(new Map<string, unknown>());
  const firstIngest = useRef(true);

  const refresh = useCallback(async () => {
    const db = await getExecutor();
    const stored = await listOrders(db, {
      status: 'pending',
      limit: 200,
    });
    const now = Math.floor(Date.now() / 1000);
    setOrders(stored.filter(order => order.expiresAt > now));
  }, []);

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
        const result = await ingestOrderEvents(db, [
          ...events.current.values(),
        ]);
        if (firstIngest.current) {
          firstIngest.current = false;
          mark('orders:first-ingest', {
            events: events.current.size,
            orders: result.orders.length,
          });
        }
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

  const visible = orders.filter(order => order.side === sideFilter);

  const onNewOrder = () =>
    Alert.alert('Nueva orden', '¿Qué quieres ofrecer?', [
      {
        text: 'Vender sats',
        onPress: () => router.push('/order/new?side=sell'),
      },
      {
        text: 'Comprar sats',
        onPress: () => router.push('/order/new?side=buy'),
      },
      { text: 'Cancelar', style: 'cancel' },
    ]);

  return (
    <Screen
      header={<AppHeader active="book" />}
      footer={<BottomTabs active="book" />}
      floating={
        <Pressable
          onPress={onNewOrder}
          style={styles.fab}
          accessibilityLabel="Nueva orden"
          accessibilityRole="button"
        >
          <Text style={styles.fabText}>+</Text>
        </Pressable>
      }
    >
      <Title>Libro</Title>
      <Muted>
        Órdenes públicas de mutinynet. Entra en una para ver el escrow o tomarla.
      </Muted>

      <TestnetBanner />

      {error ? <ErrorText>{error}</ErrorText> : null}

      {connectionError ? (
        <Card>
          <ErrorText>
            Sin conexión con el operador: {connectionError}. Puedes seguir viendo
            órdenes guardadas.
          </ErrorText>
          <Button
            label="Reintentar conexión"
            variant="secondary"
            onPress={() => void reconnectArkade()}
          />
        </Card>
      ) : !arkade ? (
        <Muted>Conectando con el operador de mutinynet…</Muted>
      ) : null}

      <Choice options={SIDES} value={sideFilter} onChange={setSideFilter} />

      {visible.length === 0 ? (
        <Card>
          <Text style={styles.empty}>
            No hay órdenes de {sideFilter === 'sell' ? 'venta' : 'compra'}.
          </Text>
          <Muted>
            Toca + para publicar una, o espera a que llegue un evento de los
            relays.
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
    </Screen>
  );
}

const styles = StyleSheet.create({
  fab: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  fabText: {
    color: colors.accentText,
    fontSize: 32,
    lineHeight: 34,
    fontWeight: '700',
    marginTop: -2,
  },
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
});
