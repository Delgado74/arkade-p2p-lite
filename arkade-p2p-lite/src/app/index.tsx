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
import type { Currency, Order, Side } from '../lib/validation/schemas';
import { errorMessage } from '../lib/errors';

type SideFilter = 'all' | Side;
type CurrencyFilter = 'all' | Currency;

const SIDES = [
  { value: 'all' as const, label: 'Todas' },
  { value: 'sell' as const, label: 'Venden' },
  { value: 'buy' as const, label: 'Compran' },
];

const CURRENCIES = [
  { value: 'all' as const, label: 'Todas' },
  { value: 'CUP' as const, label: 'CUP' },
  { value: 'USD' as const, label: 'USD' },
  { value: 'EUR' as const, label: 'EUR' },
];

export default function OrderBookScreen() {
  const router = useRouter();
  const { status, hasWallet, wallet, nostr, connectionError } = useSession();
  const [orders, setOrders] = useState<Order[]>([]);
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
    <Screen header={<AppHeader active="book" />} footer={<BottomTabs active="book" />}>
      
      <Title>Libro</Title>
      <Muted>
        Órdenes públicas de mutinynet. Entra en una para ver el escrow o tomarla.
      </Muted>

      <TestnetBanner />

      {error ? <ErrorText>{error}</ErrorText> : null}

      {connectionError ? (
        <ErrorText>
          Sin conexión con el operador: {connectionError}. Puedes seguir viendo
          órdenes guardadas.
        </ErrorText>
      ) : null}

      <Button
        label="Publicar orden"
        onPress={() => router.push('/order/new')}
      />

      <Choice options={SIDES} value={sideFilter} onChange={setSideFilter} />
      <Choice
        options={CURRENCIES}
        value={currencyFilter}
        onChange={setCurrencyFilter}
      />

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
    </Screen>
  );
}

const styles = StyleSheet.create({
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
