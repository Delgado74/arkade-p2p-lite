import { useCallback, useState } from 'react';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  Button,
  Card,
  ErrorText,
  Field,
  Label,
  Loading,
  Muted,
  Screen,
  Subtitle,
  Title,
  colors,
} from '../../components/ui';
import { AppHeader, BottomTabs } from '../../components/AppHeader';
import { useSession } from '../../lib/session/SessionProvider';
import { useTradeContext } from '../../lib/useTradeContext';
import { getExecutor } from '../../lib/storage/db';
import {
  getTrade,
  listMessages,
  type TradeRow,
} from '../../lib/storage/repositories';
import { chatTextFromStored, sendChatMessage } from '../../lib/trade/chat';
import { shortId } from '../../lib/trade/ids';
import { errorMessage } from '../../lib/errors';

type ChatView = {
  id: string;
  authorPubkey: string;
  text: string;
  createdAt: string;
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

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { status, hasWallet, wallet, syncError } = useSession();
  const buildContext = useTradeContext();
  const [trade, setTrade] = useState<TradeRow | null>(null);
  const [messages, setMessages] = useState<ChatView[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    const db = await getExecutor();
    const found = await getTrade(db, id);
    setTrade(found);
    if (!found) {
      setMessages([]);
      return;
    }
    const stored = await listMessages(db, found.id);
    setMessages(
      stored.flatMap(item => {
        const body = chatTextFromStored(item.content);
        return body
          ? [
              {
                id: item.eventId,
                authorPubkey: item.authorPubkey,
                text: body,
                createdAt: item.createdAt,
              },
            ]
          : [];
      })
    );
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      if (status !== 'unlocked') return;
      load().catch(caught => setError(errorMessage(caught)));
    }, [status, load])
  );

  useFocusEffect(
    useCallback(() => {
      if (status !== 'unlocked') return;
      const timer = setInterval(() => {
        load().catch(() => undefined);
      }, 4000);
      return () => clearInterval(timer);
    }, [status, load])
  );

  const onSend = async () => {
    setError('');
    setBusy(true);
    try {
      if (!trade) throw new Error('Comercio no encontrado.');
      if (!text.trim()) throw new Error('Escribe un mensaje.');
      const ctx = await buildContext();
      if (!ctx) {
        throw new Error('Necesitas conexión con el operador de mutinynet.');
      }
      await sendChatMessage(ctx, trade.id, text);
      setText('');
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  if (status === 'loading') return <Loading />;
  if (status === 'locked') {
    return <Redirect href={hasWallet ? '/unlock' : '/welcome'} />;
  }

  const counterparty = trade
    ? trade.satsSellerPubkey === wallet?.nostr.pubkey
      ? trade.fiatBuyerPubkey
      : trade.satsSellerPubkey
    : '';

  const composer = trade ? (
    <View style={styles.composer}>
      <View style={styles.composerRow}>
        <Field
          value={text}
          onChangeText={setText}
          placeholder="Escribe un mensaje…"
          multiline
          maxLength={1000}
          style={styles.chatInput}
        />
        <Pressable
          accessibilityRole="button"
          onPress={() => void onSend()}
          disabled={busy || text.trim().length === 0}
          style={[
            styles.sendButton,
            (busy || text.trim().length === 0) && styles.sendButtonDisabled,
          ]}
        >
          <Text style={styles.sendLabel}>{busy ? '…' : 'Enviar'}</Text>
        </Pressable>
      </View>
    </View>
  ) : null;

  return (
    <Screen
      scrollToEnd
      header={<AppHeader active="chat" />}
      footer={
        <View>
          {composer}
          <BottomTabs active="chat" />
        </View>
      }
    >
      <Title>Chat</Title>
      <Subtitle>
        Mensajes cifrados con NIP-17. Úsalos para acordar el pago fiat (tarjeta,
        teléfono, cuenta). Nunca envíes tu frase semilla.
      </Subtitle>

      {syncError ? (
        <ErrorText>Aviso de la contraparte: {syncError}</ErrorText>
      ) : null}

      {trade ? (
        <>
          <Card>
            <Text style={styles.counterparty}>
              Contraparte: {shortId(counterparty, 16)}
            </Text>
            <Muted>
              {trade.sats.toLocaleString()} sats · {trade.fiatAmount}{' '}
              {trade.currency} · {STATUS_LABELS[trade.status]}
            </Muted>
            <Button
              label="Ver operación"
              variant="secondary"
              onPress={() => router.push(`/trade/${trade.orderId}`)}
            />
          </Card>

          <Card>
            <Label>Conversación</Label>
            {messages.length === 0 ? (
              <Muted>Aún no hay mensajes en este comercio.</Muted>
            ) : (
              messages.map(message => {
                const own = message.authorPubkey === wallet?.nostr.pubkey;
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
          </Card>
        </>
      ) : (
        <Card>
          <Text style={styles.empty}>Comercio no encontrado.</Text>
          <Muted>Vuelve al chat y elige otra conversación.</Muted>
        </Card>
      )}

      <ErrorText>{error}</ErrorText>
      <Button
        label="Volver al chat"
        variant="secondary"
        onPress={() => router.replace('/messages')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  counterparty: { color: colors.accent, fontSize: 14, fontWeight: '700' },
  empty: { color: colors.text, fontSize: 14 },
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
  chatInput: {
    flex: 1,
    minHeight: 44,
    maxHeight: 110,
    paddingVertical: 10,
    textAlignVertical: 'top',
  },
  composer: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
  },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  sendButton: {
    borderRadius: 10,
    backgroundColor: colors.accent,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  sendButtonDisabled: { opacity: 0.5 },
  sendLabel: { color: colors.accentText, fontWeight: '700', fontSize: 14 },
});
