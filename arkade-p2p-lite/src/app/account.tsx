import { useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { nip19 } from 'nostr-tools';
import {
  Button,
  Card,
  ErrorText,
  Label,
  Loading,
  Muted,
  PasswordField,
  Screen,
  Subtitle,
  Title,
  colors,
} from '../components/ui';
import { AppHeader, BottomTabs } from '../components/AppHeader';
import { CopyRow } from '../components/CopyRow';
import { arbiterBindingDigest } from '../lib/arbiters/attestation';
import { fromHex, toHex } from '../lib/crypto/hash';
import { errorMessage } from '../lib/errors';
import { shortKey } from '../lib/identity/format';
import { unlockWithPassphrase } from '../lib/identity/wallet';
import { useSession } from '../lib/session/SessionProvider';

export default function AccountScreen() {
  const router = useRouter();
  const { status, hasWallet, wallet, address, nostr, lock, confirmBackup } =
    useSession();
  const [secretsStep, setSecretsStep] = useState<'hidden' | 'prompt' | 'visible'>('hidden');
  const [passphrase, setPassphrase] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [secretsError, setSecretsError] = useState('');
  const [attestation, setAttestation] = useState<
    'idle' | 'sending' | 'sent'
  >('idle');
  const [attestationId, setAttestationId] = useState('');
  const [attestationError, setAttestationError] = useState('');

  async function revealSecrets() {
    setSecretsError('');
    if (!passphrase) {
      setSecretsError('Introduce tu passphrase para mostrar los secretos.');
      return;
    }
    setVerifying(true);
    try {
      await unlockWithPassphrase(passphrase);
      setPassphrase('');
      setSecretsStep('visible');
      void confirmBackup().catch(() => undefined);
    } catch (caught) {
      setSecretsError(errorMessage(caught));
    } finally {
      setVerifying(false);
    }
  }

  function hideSecrets() {
    setPassphrase('');
    setSecretsError('');
    setSecretsStep('hidden');
  }

  async function publishAttestation() {
    if (!nostr || !wallet) return;
    setAttestation('sending');
    setAttestationError('');
    try {
      const digest = fromHex(arbiterBindingDigest(wallet.nostr.pubkey));
      const signature = await wallet.arkade.signMessage(digest, 'schnorr');
      const event = await nostr.publishAttestation({
        arkadePubkey: wallet.arkadePubkey,
        arkadeSignature: toHex(signature),
      });
      setAttestationId(event.id);
      setAttestation('sent');
    } catch (error) {
      setAttestation('idle');
      setAttestationError(
        error instanceof Error ? error.message : 'No se pudo publicar.'
      );
    }
  }

  if (status === 'loading') return <Loading />;
  if (status === 'locked') {
    return <Redirect href={hasWallet ? '/unlock' : '/welcome'} />;
  }

  const nsec = wallet ? nip19.nsecEncode(wallet.nostr.secretKey) : '';
  const npub = wallet ? nip19.npubEncode(wallet.nostr.pubkey) : '';

  return (
    <Screen header={<AppHeader active="account" />} footer={<BottomTabs active="account" />}>

      <Title>Cuenta</Title>
      <Subtitle>
        Esta billetera solo firma los acuerdos y los mensajes. Los sats del
        escrow los fondeas y los cobras en la dirección que indiques en cada
        comercio.
      </Subtitle>

      <Card>
        <Text style={styles.warnTitle}>Secretos de recuperación (Seed y nsec)</Text>
        <Muted>
          Quien tenga tu frase de 12 palabras o tu nsec puede controlar tu
          identidad y gastar tus sats. Es una billetera de prueba en mutinynet:
          no la uses con fondos reales.
        </Muted>

        {secretsStep === 'hidden' ? (
          <Button
            label="MOSTRAR SEED Y NSEC"
            variant="secondary"
            onPress={() => {
              setSecretsError('');
              setSecretsStep('prompt');
            }}
          />
        ) : null}

        {secretsStep === 'prompt' ? (
          <>
            <Label>Introduce tu passphrase</Label>
            <PasswordField
              value={passphrase}
              onChangeText={setPassphrase}
              placeholder="Tu passphrase"
              onSubmitEditing={revealSecrets}
            />
            <ErrorText>{secretsError}</ErrorText>
            <Button
              label={verifying ? 'VERIFICANDO…' : 'CONFIRMAR Y MOSTRAR'}
              disabled={verifying}
              onPress={revealSecrets}
            />
            <Button
              label="Cancelar"
              variant="secondary"
              onPress={hideSecrets}
            />
          </>
        ) : null}

        {secretsStep === 'visible' ? (
          <>
            <CopyRow
              label="Frase de recuperación (Seed)"
              value={wallet?.mnemonic ?? ''}
              hint="Apúntala en papel. Nunca la compartas ni la pegues en un chat."
            />
            <CopyRow
              label="Clave privada Nostr (nsec)"
              value={nsec}
              hint="Permite importar tu identidad Nostr o firmar eventos como mantenedor/árbitro. No la compartas."
            />
            <Button
              label="Ocultar seed y nsec"
              variant="secondary"
              onPress={hideSecrets}
            />
          </>
        ) : null}
      </Card>

      <Card>
        <CopyRow
          label="Dirección Arkade (tu billetera)"
          value={address || 'Conectando con el operador…'}
          hint="Úsala como reembolso o cobro si quieres que los sats lleguen aquí."
        />
      </Card>

      <Card>
        <CopyRow
          label="Identidad Nostr (npub)"
          value={npub}
          hint="Compártela si vas a ser incluido en la lista de árbitros."
        />
        <CopyRow
          label="Clave pública Nostr (hex)"
          value={wallet?.nostr.pubkey ?? ''}
          hint="Identidad pública en el libro de órdenes."
        />
      </Card>

      <Card>
        <CopyRow
          label="Clave pública Arkade"
          value={wallet?.arkadePubkey ?? ''}
          hint="Es pública: identifica tu clave en el panel de árbitros y en el escrow. No permite gastar sats."
        />
        <Muted>
          Huella: {shortKey(wallet?.arkadePubkey ?? '')} · compárala con la lista
          curada antes de aceptar un panel.
        </Muted>
      </Card>

      <Card>
        <Text style={styles.warnTitle}>Modo árbitro</Text>
        <Muted>
          Si vas a actuar como árbitro, publica una atestación firmada que ata tu
          npub a tu clave Arkade. Es pública, no mueve sats y no te da acceso a
          ningún escrow: solo permite que un comprador verifique que la clave del
          panel es tuya.
        </Muted>
        {attestation === 'sent' ? (
          <CopyRow
            label="Atestación publicada"
            value={attestationId}
            hint="Evento kind 38385 firmado con tu npub y tu clave Arkade. Se puede volver a publicar si rotas tu clave."
          />
        ) : (
          <Button
            label={
              attestation === 'sending'
                ? 'PUBLICANDO…'
                : 'PUBLICAR ATESTACIÓN DE ÁRBITRO'
            }
            variant="secondary"
            disabled={attestation === 'sending' || !wallet}
            onPress={publishAttestation}
          />
        )}
        <ErrorText>{attestationError}</ErrorText>
      </Card>

      <Button
        label="Bloquear ahora"
        variant="danger"
        onPress={() => {
          hideSecrets();
          lock();
          router.replace('/unlock');
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  warnTitle: { color: colors.danger, fontSize: 15, fontWeight: '700' },
});
