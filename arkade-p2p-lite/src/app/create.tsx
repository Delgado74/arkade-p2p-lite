import { useState } from 'react';
import { useRouter } from 'expo-router';
import { StyleSheet, Switch, Text, View } from 'react-native';
import {
  Button,
  Card,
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
import { newWalletMnemonic } from '../lib/identity/wallet';
import {
  MIN_PASSPHRASE_LENGTH,
  canUseBiometrics,
} from '../lib/storage/secureVault';
import { errorMessage } from '../lib/errors';

export default function CreateWalletScreen() {
  const router = useRouter();
  const { setupWallet } = useSession();
  const [mnemonic] = useState(() => newWalletMnemonic());
  const [passphrase, setPassphrase] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [useBiometrics, setUseBiometrics] = useState(false);
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const biometricsAvailable = canUseBiometrics();

  const onCreate = async () => {
    setError('');
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
      setError(`La passphrase debe tener al menos ${MIN_PASSPHRASE_LENGTH} caracteres.`);
      return;
    }
    if (passphrase !== confirmation) {
      setError('Las passphrases no coinciden.');
      return;
    }
    if (!backupConfirmed) {
      setError('Confirma que guardaste la frase antes de continuar.');
      return;
    }
    setBusy(true);
    try {
      await setupWallet({
        mnemonic,
        passphrase,
        useBiometrics,
        backupConfirmed: true,
      });
      router.replace('/');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Title>Nueva billetera</Title>
      <Subtitle>
        Esta frase es la única forma de recuperar tus sats. Escríbela en papel y
        guárdala fuera del teléfono. Nunca la compartas.
      </Subtitle>
      <TestnetBanner />

      <Card>
        <Label>Frase de recuperación (12 palabras)</Label>
        <Text style={styles.mnemonic}>{mnemonic}</Text>
        <Muted>
          La app no puede recuperarla por ti. Si la pierdes, pierdes el acceso.
        </Muted>
      </Card>

      <View style={styles.checkRow}>
        <Switch
          value={backupConfirmed}
          onValueChange={setBackupConfirmed}
          trackColor={{ false: colors.border, true: colors.accent }}
        />
        <Muted>Guardé la frase en un lugar seguro y sin conexión.</Muted>
      </View>

      <Card>
        <Label>Passphrase de la billetera</Label>
        <Field
          value={passphrase}
          onChangeText={setPassphrase}
          placeholder={`Mínimo ${MIN_PASSPHRASE_LENGTH} caracteres`}
          secureTextEntry
        />
        <Label>Repite la passphrase</Label>
        <Field
          value={confirmation}
          onChangeText={setConfirmation}
          placeholder="Repite la passphrase"
          secureTextEntry
        />
        <Muted>
          La passphrase cifra la frase en el Keystore de Android. No se puede
          recuperar si la olvidas.
        </Muted>
      </Card>

      {biometricsAvailable ? (
        <View style={styles.checkRow}>
          <Switch
            value={useBiometrics}
            onValueChange={setUseBiometrics}
            trackColor={{ false: colors.border, true: colors.accent }}
          />
          <Muted>Permitir desbloqueo con biometría (opcional).</Muted>
        </View>
      ) : null}

      <ErrorText>{error}</ErrorText>
      <Button label={busy ? 'Creando…' : 'Crear billetera'} onPress={onCreate} disabled={busy} />
      <Button label="Cancelar" variant="secondary" onPress={() => router.back()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  mnemonic: {
    color: colors.text,
    fontSize: 17,
    lineHeight: 28,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  checkRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
});
