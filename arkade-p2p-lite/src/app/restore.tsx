import { useState } from 'react';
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
import { isValidMnemonic, MIN_PASSPHRASE_LENGTH } from '../lib/storage/secureVault';
import { errorMessage } from '../lib/errors';

export default function RestoreWalletScreen() {
  const router = useRouter();
  const { setupWallet } = useSession();
  const [mnemonic, setMnemonic] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const onRestore = async () => {
    setError('');
    if (!isValidMnemonic(mnemonic)) {
      setError('La frase no es una mnemónica BIP39 válida.');
      return;
    }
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
      <Title>Restaurar billetera</Title>
      <Subtitle>
        Introduce tu frase de 12 o 24 palabras. Se cifrará de nuevo con una
        passphrase local antes de guardarse.
      </Subtitle>
      <TestnetBanner />

      <Card>
        <Label>Frase de recuperación</Label>
        <Field
          value={mnemonic}
          onChangeText={setMnemonic}
          placeholder="palabra palabra palabra…"
          multiline
          style={styles.phrase}
        />
      </Card>

      <Card>
        <Label>Nueva passphrase</Label>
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
          La passphrase protege la semilla en este dispositivo. No hay
          recuperación si la olvidas.
        </Muted>
      </Card>

      <ErrorText>{error}</ErrorText>
      <Button label={busy ? 'Restaurando…' : 'Restaurar'} onPress={onRestore} disabled={busy} />
      <Button label="Cancelar" variant="secondary" onPress={() => router.back()} />
    </Screen>
  );
}

const styles = {
  phrase: { minHeight: 96, textAlignVertical: 'top' as const },
};
