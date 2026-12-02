import { useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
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
} from '../components/ui';
import { TestnetBanner } from '../components/TestnetBanner';
import { useSession } from '../lib/session/SessionProvider';
import { NETWORK } from '../constants/network';
import { escrowProgramHash } from '../lib/escrow/provider';
import { errorMessage } from '../lib/errors';
import { type Currency } from '../lib/validation/schemas';

const CURRENCIES = [
  { value: 'CUP' as const, label: 'CUP' },
  { value: 'USD' as const, label: 'USD' },
  { value: 'EUR' as const, label: 'EUR' },
];

export default function SettingsScreen() {
  const router = useRouter();
  const { status, hasWallet, settings, updateSettings, lock } = useSession();
  const [relays, setRelays] = useState(settings.relays.join('\n'));
  const [currency, setCurrency] = useState<Currency>(settings.defaultCurrency);
  const [timeout, setTimeoutValue] = useState(String(settings.tradeTimeoutSeconds));
  const [expiry, setExpiry] = useState(String(settings.orderExpiryMinutes));
  const [autoLock, setAutoLock] = useState(String(settings.autoLockSeconds));
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  if (status === 'loading') return <Screen><Text style={styles.text}>Cargando…</Text></Screen>;
  if (status === 'locked') {
    return <Redirect href={hasWallet ? '/unlock' : '/welcome'} />;
  }

  const onSave = async () => {
    setError('');
    setMessage('');
    try {
      await updateSettings({
        relays: relays.split(/[\n,]+/).map(item => item.trim()).filter(Boolean),
        defaultCurrency: currency,
        tradeTimeoutSeconds: Number(timeout),
        orderExpiryMinutes: Number(expiry),
        autoLockSeconds: Number(autoLock),
      });
      setMessage('Ajustes guardados.');
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  return (
    <Screen>
      <Title>Ajustes</Title>
      <Subtitle>
        Solo mutinynet. Los endpoints y el programa de escrow están fijados por
        esta compilación.
      </Subtitle>
      <TestnetBanner />

      <Card>
        <Label>Red</Label>
        <Text style={styles.text}>{NETWORK.name}</Text>
        <Label>Operador</Label>
        <Text style={styles.text}>{NETWORK.operatorUrl}</Text>
        <Label>Emulador</Label>
        <Text style={styles.text}>{NETWORK.emulatorUrl}</Text>
        <Label>Programa de escrow (hash)</Label>
        <Text style={styles.hash}>{escrowProgramHash()}</Text>
      </Card>

      <Card>
        <Label>Relays (uno por línea)</Label>
        <Field
          value={relays}
          onChangeText={setRelays}
          multiline
          style={styles.multiline}
        />
        <Label>Moneda por defecto</Label>
        <Choice options={CURRENCIES} value={currency} onChange={setCurrency} />
        <Label>Timeout del escrow (segundos)</Label>
        <Field value={timeout} onChangeText={setTimeoutValue} keyboardType="number-pad" />
        <Label>Expiración de orden (minutos)</Label>
        <Field value={expiry} onChangeText={setExpiry} keyboardType="number-pad" />
        <Label>Bloqueo automático (segundos)</Label>
        <Field value={autoLock} onChangeText={setAutoLock} keyboardType="number-pad" />
        <Muted>
          El timeout se fija al crear cada comercio; cambiarlo aquí no altera
          acuerdos ya existentes.
        </Muted>
      </Card>

      <ErrorText>{error}</ErrorText>
      {message ? <Text style={styles.ok}>{message}</Text> : null}
      <Button label="Guardar ajustes" onPress={onSave} />
      <Button label="Volver" variant="secondary" onPress={() => router.back()} />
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
  text: { color: colors.text, fontSize: 14 },
  hash: { color: colors.muted, fontSize: 11, lineHeight: 16 },
  multiline: { minHeight: 88, textAlignVertical: 'top' },
  ok: { color: colors.success, fontSize: 13 },
});
