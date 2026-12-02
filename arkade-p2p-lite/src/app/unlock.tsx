import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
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
} from '../components/ui';
import { TestnetBanner } from '../components/TestnetBanner';
import { useSession } from '../lib/session/SessionProvider';
import { hasBiometricUnlock } from '../lib/storage/secureVault';
import { errorMessage } from '../lib/errors';

export default function UnlockScreen() {
  const router = useRouter();
  const { unlock, unlockBiometrics, status } = useSession();
  const [passphrase, setPassphrase] = useState('');
  const [biometrics, setBiometrics] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    hasBiometricUnlock()
      .then(setBiometrics)
      .catch(() => setBiometrics(false));
  }, []);

  useEffect(() => {
    if (status === 'unlocked') router.replace('/');
  }, [status, router]);

  const onUnlock = async () => {
    setError('');
    if (!passphrase) {
      setError('Introduce tu passphrase.');
      return;
    }
    setBusy(true);
    try {
      await unlock(passphrase);
      router.replace('/');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  const onBiometrics = async () => {
    setError('');
    setBusy(true);
    try {
      await unlockBiometrics();
      router.replace('/');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Title>Desbloquear</Title>
      <Subtitle>
        La billetera está bloqueada. Introduce tu passphrase para derivar las
        claves solo en memoria.
      </Subtitle>
      <TestnetBanner />

      <Card>
        <Label>Passphrase</Label>
        <Field
          value={passphrase}
          onChangeText={setPassphrase}
          placeholder="Tu passphrase"
          secureTextEntry
          onSubmitEditing={onUnlock}
        />
        <Muted>Tras varios minutos en segundo plano se bloquea sola.</Muted>
      </Card>

      <ErrorText>{error}</ErrorText>
      <Button label={busy ? 'Desbloqueando…' : 'Desbloquear'} onPress={onUnlock} disabled={busy} />
      {biometrics ? (
        <Button
          label="Usar biometría"
          variant="secondary"
          onPress={onBiometrics}
          disabled={busy}
        />
      ) : null}
      <Button label="Volver" variant="secondary" onPress={() => router.replace('/welcome')} />
    </Screen>
  );
}
