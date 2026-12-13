import { useEffect, useState } from 'react';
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
import { AppHeader, BottomTabs } from '../components/AppHeader';
import { MAINTAINER_PUBKEY } from '../constants/arbiters';
import {
  embeddedArbiterList,
  loadCachedArbiterList,
  type ArbiterList,
} from '../lib/arbiters/list';
import { useSession } from '../lib/session/SessionProvider';
import { getExecutor } from '../lib/storage/db';
import { errorMessage } from '../lib/errors';
import { type Currency } from '../lib/validation/schemas';

const CURRENCIES = [
  { value: 'CUP' as const, label: 'CUP' },
  { value: 'USD' as const, label: 'USD' },
  { value: 'EUR' as const, label: 'EUR' },
];

const LOCK_OPTIONS = [
  { value: 'on' as const, label: 'Activado' },
  { value: 'off' as const, label: 'Desactivado' },
];

export default function SettingsScreen() {
  const router = useRouter();
  const { status, hasWallet, wallet, settings, updateSettings, lock } = useSession();
  const [relays, setRelays] = useState(settings.relays.join('\n'));
  const [currency, setCurrency] = useState<Currency>(settings.defaultCurrency);
  const [timeout, setTimeoutValue] = useState(String(settings.tradeTimeoutSeconds));
  const [expiry, setExpiry] = useState(String(settings.orderExpiryMinutes));
  const [lockMode, setLockMode] = useState<'on' | 'off'>(
    settings.requireUnlock ? 'on' : 'off'
  );
  const [panel, setPanel] = useState<ArbiterList>(() => embeddedArbiterList());
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (status !== 'unlocked') return;
    let active = true;
    void (async () => {
      try {
        const db = await getExecutor();
        const cached = await loadCachedArbiterList(db);
        if (active && cached) setPanel(cached);
      } catch {
        // Conserva la lista embebida.
      }
    })();
    return () => {
      active = false;
    };
  }, [status]);

  const isMaintainer = wallet?.nostr.pubkey === MAINTAINER_PUBKEY;

  if (status === 'loading') {
    return (
      <Screen>
        <Text style={styles.text}>Cargando…</Text>
      </Screen>
    );
  }
  if (status === 'locked') {
    return <Redirect href={hasWallet ? '/unlock' : '/welcome'} />;
  }

  const onSave = async () => {
    setError('');
    setMessage('');
    try {
      await updateSettings({
        relays: relays
          .split(/[\n,]+/)
          .map(item => item.trim())
          .filter(Boolean),
        defaultCurrency: currency,
        tradeTimeoutSeconds: Number(timeout),
        orderExpiryMinutes: Number(expiry),
        requireUnlock: lockMode === 'on',
        autoLockSeconds: 10 * 60,
      });
      setMessage('Ajustes guardados.');
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  return (
    <Screen header={<AppHeader active="settings" />} footer={<BottomTabs active="settings" />}>
      
      <Title>Configuración</Title>
      <Subtitle>
        Solo mutinynet. Los endpoints y el programa de escrow están fijados por
        esta compilación.
      </Subtitle>

      <Card>
        <Label>Bloqueo de pantalla</Label>
        <Choice options={LOCK_OPTIONS} value={lockMode} onChange={setLockMode} />
        <Muted>
          Activado: se pide la passphrase al abrir y, si dejas la app más de 10
          minutos en segundo plano, se bloquea. Desactivado: la app abre directo
          para probar; la frase queda en el almacén seguro del sistema.
        </Muted>
        <Muted>
          Con el bloqueo desactivado cualquiera con el teléfono desbloqueado
          puede firmar. Úsalo solo en mutinynet.
        </Muted>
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
        <Field
          value={timeout}
          onChangeText={setTimeoutValue}
          keyboardType="number-pad"
        />
        <Label>Expiración de orden (minutos)</Label>
        <Field
          value={expiry}
          onChangeText={setExpiry}
          keyboardType="number-pad"
        />
        <Muted>
          El timeout se fija al crear cada comercio; cambiarlo aquí no altera
          acuerdos ya existentes.
        </Muted>
      </Card>

      <Card>
        <Label>Panel de árbitros activo (v{panel.version})</Label>
        <Muted>
          {panel.members.map(member => member.name).join(' · ')}
        </Muted>
        <Muted>
          Firmado por el mantenedor (evento Nostr kind 38386). Se usa al derivar
          nuevos escrows.
        </Muted>
        {isMaintainer ? (
          <Button
            label="Administrar panel de árbitros"
            variant="secondary"
            onPress={() => router.push('/admin-arbiters')}
          />
        ) : null}
      </Card>

      <ErrorText>{error}</ErrorText>
      {message ? <Text style={styles.ok}>{message}</Text> : null}
      <Button label="Guardar ajustes" onPress={onSave} />
      <Button
        label="Bloquear ahora"
        variant="secondary"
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
  multiline: { minHeight: 88, textAlignVertical: 'top' },
  ok: { color: colors.success, fontSize: 13 },
});
