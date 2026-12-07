import { useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import {
  Button,
  Card,
  Loading,
  Muted,
  Screen,
  Subtitle,
  Title,
  colors,
} from '../components/ui';
import { AppHeader, BottomTabs } from '../components/AppHeader';
import { CopyRow } from '../components/CopyRow';
import { shortKey } from '../lib/identity/format';
import { useSession } from '../lib/session/SessionProvider';

export default function AccountScreen() {
  const router = useRouter();
  const { status, hasWallet, wallet, address, lock } = useSession();
  const [showSeed, setShowSeed] = useState(false);

  if (status === 'loading') return <Loading />;
  if (status === 'locked') {
    return <Redirect href={hasWallet ? '/unlock' : '/welcome'} />;
  }

  return (
    <Screen header={<AppHeader active="account" />} footer={<BottomTabs active="account" />}>
      
      <Title>Cuenta</Title>
      <Subtitle>
        Esta billetera solo firma los acuerdos y los mensajes. Los sats del
        escrow los fondeas y los cobras en la dirección que indiques en cada
        comercio.
      </Subtitle>

      <Card>
        <Text style={styles.warnTitle}>Frase de recuperación</Text>
        <Muted>
          Quien tenga estas 12 palabras puede gastar tus sats. Es una billetera
          de prueba en mutinynet: no la uses con fondos reales.
        </Muted>
        {showSeed ? (
          <CopyRow
            label="Seed"
            value={wallet?.mnemonic ?? ''}
            hint="Apúntala en papel. Nunca la compartas ni la pegues en un chat."
          />
        ) : (
          <Button
            label="MOSTRAR FRASE"
            variant="secondary"
            onPress={() => setShowSeed(true)}
          />
        )}
        {showSeed ? (
          <Button
            label="Ocultar frase"
            variant="secondary"
            onPress={() => setShowSeed(false)}
          />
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
          label="Clave pública Nostr"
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

      <Button
        label="Bloquear ahora"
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
  warnTitle: { color: colors.danger, fontSize: 15, fontWeight: '700' },
});
