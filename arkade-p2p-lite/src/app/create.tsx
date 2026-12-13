import { useState } from 'react';
import { useRouter } from 'expo-router';
import { StyleSheet, Switch, View } from 'react-native';
import {
  Button,
  Card,
  ErrorText,
  Label,
  Muted,
  PasswordField,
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
    setBusy(true);
    try {
      await setupWallet({
        mnemonic,
        passphrase,
        useBiometrics,
        backupConfirmed: false,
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
        Crea una passphrase para cifrar tu billetera en este dispositivo. Podrás
        ver y respaldar tu frase de recuperación (seed) y tu nsec en la sección
        Cuenta introduciendo esta passphrase.
      </Subtitle>
      <TestnetBanner />

      <Card>
        <Label>Passphrase de la billetera</Label>
        <PasswordField
          value={passphrase}
          onChangeText={setPassphrase}
          placeholder={`Mínimo ${MIN_PASSPHRASE_LENGTH} caracteres`}
        />
        <Label>Repite la passphrase</Label>
        <PasswordField
          value={confirmation}
          onChangeText={setConfirmation}
          placeholder="Repite la passphrase"
        />
        <Muted>
          La passphrase cifra la semilla en el Keystore de Android y se pedirá
          para revelar tu seed o tu nsec. No se puede recuperar si la olvidas.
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
  checkRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
});
