import { useCallback, useState } from 'react';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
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
import { getExecutor } from '../lib/storage/db';
import {
  listRecentMessages,
  listTrades,
  type TradeRow,
} from '../lib/storage/repositories';
import { chatTextFromStored } from '../lib/trade/chat';
import { isTerminal } from '../lib/trade/state';
import { shortId } from '../lib/trade/ids';
import { errorMessage } from '../lib/errors';

type Thread = {
  trade: TradeRow;
  counterparty: string;
  lastText: string;
  lastAt: string;
  count: number;
};

const STATUS_LABELS: Record<TradeRow['status'], string> = {
  created: 'Invitación',
  taken: 'Tomada',
  escrow_derived: 'Escrow listo',
  funded: 'Fondeado',
  fiat_sent: 'Fiat enviado',
  released: 'Liberado',
  refunded: 'Reembolsado',
  cancelled: 'Cancelado',
};

export default function MessagesScreen() {
  const router = useRouter();
  const { status, hasWallet, wallet, syncError } = useSession();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!wallet) return;
    const db = await getExecutor();
    const trades = await listTrades(db);
    const messages = await listRecentMessages(db);

    // El inbox muestra todos los comercios abiertos, aunque todavía no tengan
    // mensajes: así se puede iniciar la conversación desde cero.
    const latest = new Map<string, { text: string; at: string }>();
    const counts = new Map<string, number>();
    for (const message of messages) {
      counts.set(message.tradeId, (counts.get(message.tradeId) ?? 0) + 1);
      const body = chatTextFromStored(message.content);
      if (!body || latest.has(message.tradeId)) continue;
      latest.set(message.tradeId, { text: body, at: message.createdAt });
    }

    const collected: Thread[] = [];
    for (const trade of trades) {
      // Los comercios concluidos (liberados, devueltos o cancelados) salen
      // del inbox: ya no hay nada que acordar.
      if (isTerminal(trade.status)) continue;
      const count = counts.get(trade.id) ?? 0;
      const last = latest.get(trade.id);
      collected.push({
        trade,
        counterparty:
          wallet.nostr.pubkey === trade.satsSellerPubkey
            ? trade.fiatBuyerPubkey
            : trade.satsSellerPubkey,
        lastText: last?.text ?? '',
        lastAt: last?.at ?? trade.updatedAt,
        count,
      });
    }

    collected.sort((a, b) =>
      a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0
    );
    setThreads(collected);
  }, [wallet]);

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
      const timer = setInterval(refresh, 5000);
      return () => {
        active = false;
        clearInterval(timer);
      };
    }, [status, load])
  );

  if (status === 'loading') return <Loading />;
  if (status === 'locked') {
    return <Redirect href={hasWallet ? '/unlock' : '/welcome'} />;
  }

  return (
    <Screen header={<AppHeader active="chat" />} footer={<BottomTabs active="chat" />}>
      
      <Title>Chat</Title>
      <Subtitle>
        Chats privados de tus comercios. Van cifrados con NIP-17: ni los relays
        ni nadie fuera de las dos partes puede leerlos.
      </Subtitle>

      {syncError ? (
        <ErrorText>Aviso de la contraparte: {syncError}</ErrorText>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}

      {threads.length === 0 ? (
        <Card>
          <Text style={styles.empty}>Aún no hay conversaciones.</Text>
          <Muted>
            Aquí aparecen tus comercios abiertos. Entra en uno para acordar el
            pago fiat con la contraparte.
          </Muted>
        </Card>
      ) : (
        threads.map(thread => (
          <Pressable
            key={thread.trade.id}
            style={styles.thread}
            onPress={() => router.push(`/chat/${thread.trade.id}`)}
          >
            <View style={styles.row}>
              <Text style={styles.counterparty}>
                {shortId(thread.counterparty, 16)}
              </Text>
              <Text style={styles.time}>
                {new Date(thread.lastAt).toLocaleString()}
              </Text>
            </View>
            <Text style={styles.amount}>
              {thread.trade.sats.toLocaleString()} sats ·{' '}
              {thread.trade.fiatAmount} {thread.trade.currency}
            </Text>
            <Text style={styles.preview} numberOfLines={2}>
              {thread.lastText || 'Sin mensajes. Toca para escribir.'}
            </Text>
            <Text style={styles.meta}>
              {STATUS_LABELS[thread.trade.status]} ·{' '}
              {thread.count === 0
                ? 'nueva conversación'
                : `${thread.count} ${
                    thread.count === 1 ? 'mensaje' : 'mensajes'
                  }`}
            </Text>
          </Pressable>
        ))
      )}

      <Button
        label="Volver al libro"
        variant="secondary"
        onPress={() => router.replace('/')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  thread: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 4,
  },
  counterparty: { color: colors.accent, fontSize: 13, fontWeight: '700' },
  time: { color: colors.muted, fontSize: 11 },
  amount: { color: colors.text, fontSize: 15, fontWeight: '600' },
  preview: { color: colors.text, fontSize: 14, lineHeight: 20 },
  meta: { color: colors.muted, fontSize: 11, marginTop: 2 },
  empty: { color: colors.text, fontSize: 14 },
});
