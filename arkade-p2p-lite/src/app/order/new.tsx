import { useCallback, useState } from 'react';
import {
  Redirect,
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import {
  Button,
  Card,
  Choice,
  ErrorText,
  Field,
  Label,
  Muted,
  Screen,
  Subtitle,
  Title,
  colors,
} from '../../components/ui';
import { TestnetBanner } from '../../components/TestnetBanner';
import { useSession } from '../../lib/session/SessionProvider';
import { getExecutor } from '../../lib/storage/db';
import { getWalletProfile } from '../../lib/identity/wallet';
import { newOrderId } from '../../lib/nostr/orders';
import { publishAndStoreOrder } from '../../lib/trade/orders';
import { assertPayoutAddress } from '../../lib/escrow/address';
import {
  orderInputSchema,
  type Currency,
  type Side,
} from '../../lib/validation/schemas';
import { errorMessage } from '../../lib/errors';
import {
  fiatToSats,
  getRate,
  type RateQuote,
} from '../../lib/rates';
import { MIN_SATS } from '../../constants/network';

const CURRENCIES = [
  { value: 'CUP' as const, label: 'CUP' },
  { value: 'USD' as const, label: 'USD' },
  { value: 'EUR' as const, label: 'EUR' },
];

export default function NewOrderScreen() {
  const router = useRouter();
  const { side: sideParam } = useLocalSearchParams<{ side?: string }>();
  const { status, hasWallet, nostr, settings } = useSession();
  const [side, setSide] = useState<Side>(sideParam === 'buy' ? 'buy' : 'sell');
  const [sats, setSats] = useState('10000');
  const [fiatAmount, setFiatAmount] = useState('10.00');
  const [currency, setCurrency] = useState<Currency>(settings.defaultCurrency);
  const [paymentMethod, setPaymentMethod] = useState('');
  // Se deja vacío a propósito: cada parte pega la dirección de la billetera
  // donde quiere recibir los sats, sea la de esta app u otra externa.
  const [payoutAddress, setPayoutAddress] = useState('');
  const [expiryMinutes, setExpiryMinutes] = useState(
    String(settings.orderExpiryMinutes)
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [rate, setRate] = useState<RateQuote | null>(null);
  const [rateBusy, setRateBusy] = useState(false);
  const [rateError, setRateError] = useState('');

  const loadRate = useCallback(
    async (force: boolean) => {
      if (status !== 'unlocked') return;
      try {
        const db = await getExecutor();
        setRateBusy(true);
        setRateError('');
        const quote = await getRate(db, currency, {
          force,
          fetchImpl: fetch,
        });
        setRate(quote);
      } catch (caught) {
        setRate(null);
        setRateError(errorMessage(caught));
      } finally {
        setRateBusy(false);
      }
    },
    [currency, status]
  );

  useFocusEffect(
    useCallback(() => {
      void loadRate(false);
    }, [loadRate])
  );

  if (status === 'loading') {
    return <Screen><Text style={styles.loading}>Cargando…</Text></Screen>;
  }
  if (status === 'locked') {
    return <Redirect href={hasWallet ? '/unlock' : '/welcome'} />;
  }
  if (!nostr) {
    return <Redirect href="/" />;
  }

  const onCreate = async () => {
    setError('');
    setBusy(true);
    try {
      const minutes = Number(expiryMinutes);
      if (!Number.isInteger(minutes) || minutes < 5) {
        throw new Error('La expiración debe ser de al menos 5 minutos.');
      }
      const input = orderInputSchema.parse({
        side,
        sats: Number(sats),
        fiatAmount: fiatAmount.trim(),
        currency,
        paymentMethod,
        expiresAt: Math.floor(Date.now() / 1000) + minutes * 60,
      });
      const refundAddress = assertPayoutAddress(payoutAddress);
      const db = await getExecutor();
      const profile = await getWalletProfile(db);
      if (!profile?.backupConfirmedAt) {
        throw new Error('Confirma primero el respaldo de tu frase.');
      }
      await publishAndStoreOrder(db, nostr, {
        ...input,
        id: newOrderId(),
        payoutAddress: refundAddress,
      });
      router.replace('/');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const ratio = Number(sats) > 0 ? Number(fiatAmount) / Number(sats) : 0;

  const onUseRate = () => {
    setError('');
    if (!rate) {
      setError('Todavía no hay una tasa de referencia disponible.');
      return;
    }
    try {
      const fiat = Number(fiatAmount);
      const satsValue = fiatToSats(fiat, rate.rate);
      if (satsValue < MIN_SATS) {
        throw new Error(`El monto equivale a menos de ${MIN_SATS} sats.`);
      }
      setSats(String(satsValue));
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  return (
    <Screen>
      <Title>Publicar orden</Title>
      <Subtitle>
        Precio fijo. La orden es pública en Nostr y no revela datos de pago.
      </Subtitle>
      <TestnetBanner />

      <Card>
        <Label>Quiero</Label>
        <Choice
          options={[
            { value: 'sell' as const, label: 'Vender sats' },
            { value: 'buy' as const, label: 'Comprar sats' },
          ]}
          value={side}
          onChange={setSide}
        />

        <Label>Sats</Label>
        <Field value={sats} onChangeText={setSats} keyboardType="number-pad" />

        <Label>
          {side === 'sell'
            ? 'Dirección de reembolso (tark1…)'
            : 'Dirección donde recibirás los sats (tark1…)'}
        </Label>
        <Field
          value={payoutAddress}
          onChangeText={setPayoutAddress}
          placeholder="tark1…"
          autoCapitalize="none"
        />
        <Muted>
          Puede ser una billetera externa. La billetera de esta app solo firma el
          escrow; no fondea ni cobra por ti. Esta dirección no se publica en Nostr.
        </Muted>

        <Label>Monto fiat</Label>
        <Field
          value={fiatAmount}
          onChangeText={setFiatAmount}
          keyboardType="decimal-pad"
        />

        <Label>Moneda</Label>
        <Choice options={CURRENCIES} value={currency} onChange={setCurrency} />

        <Label>Referencia de mercado</Label>
        {rateBusy ? (
          <Muted>Cargando tasa de Yadio…</Muted>
        ) : rate ? (
          <>
            <Text style={styles.rateText}>
              1 BTC ={' '}
              {rate.rate.toLocaleString(undefined, {
                maximumFractionDigits: 2,
              })}{' '}
              {currency}
            </Text>
            <Muted>
              {rate.source === 'network'
                ? 'Tasa actualizada'
                : rate.source === 'cache'
                  ? 'Tasa en caché'
                  : 'Sin conexión: última tasa guardada'}
              {' · '}
              {new Date(rate.fetchedAt * 1000).toLocaleString()}
            </Muted>
            <Button
              label="CALCULAR SATS DESDE FIAT"
              variant="secondary"
              onPress={onUseRate}
            />
          </>
        ) : (
          <Muted>
            No se pudo obtener la tasa. Puedes publicar igualmente a precio fijo.
          </Muted>
        )}
        {rateError ? <Muted>{rateError}</Muted> : null}
        <Button
          label={rateBusy ? 'Actualizando…' : 'ACTUALIZAR TASA'}
          variant="secondary"
          onPress={() => void loadRate(true)}
          disabled={rateBusy}
        />
        <Muted>
          Referencia informativa. La orden se publica a precio fijo y el escrow
          no cambia.
        </Muted>

        <Label>Método de pago (preferencia)</Label>
        <Field
          value={paymentMethod}
          onChangeText={setPaymentMethod}
          placeholder="Ej. transferencia, efectivo, Zelle…"
          maxLength={80}
        />
        <Muted>
          Es solo texto informativo. Ningún pago fiat ocurre dentro de la app.
        </Muted>

        <Label>Expira en (minutos)</Label>
        <Field
          value={expiryMinutes}
          onChangeText={setExpiryMinutes}
          keyboardType="number-pad"
        />
        {ratio > 0 ? (
          <View style={styles.ratio}>
            <Text style={styles.ratioText}>
              1 sat ≈ {ratio.toFixed(6)} {currency}
            </Text>
          </View>
        ) : null}
      </Card>

      <ErrorText>{error}</ErrorText>
      <Button
        label={busy ? 'Publicando…' : 'Publicar en Nostr'}
        onPress={onCreate}
        disabled={busy}
      />
      <Button label="Cancelar" variant="secondary" onPress={() => router.back()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { color: colors.text },
  ratio: { paddingTop: 4 },
  ratioText: { color: colors.muted, fontSize: 12 },
  rateText: { color: colors.text, fontSize: 16, fontWeight: '700' },
});
