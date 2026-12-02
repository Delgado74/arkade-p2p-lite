import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { TestnetBanner } from '../components/TestnetBanner';
import {
  Button,
  Card,
  Muted,
  Screen,
  Subtitle,
  Title,
  colors,
} from '../components/ui';
import { useSession } from '../lib/session/SessionProvider';

export default function WelcomeScreen() {
  const router = useRouter();
  const { hasWallet, status } = useSession();

  return (
    <Screen>
      <View style={styles.hero}>
        <Text style={styles.badge}>ARKADE · NOSTR · P2P</Text>
        <Title>Arkade P2P Lite</Title>
        <Subtitle>
          Compra y vende sats con fiat usando un escrow en una covenant de
          Arkade. Las claves se generan y se quedan en este dispositivo.
        </Subtitle>
      </View>

      <TestnetBanner />

      <Card>
        <Text style={styles.cardTitle}>Cómo funciona</Text>
        <Muted>
          1. Publicas una orden fija en Nostr (NIP-69).{'\n'}
          2. La otra parte acepta y ambos derivan el mismo escrow.{'\n'}
          3. El vendedor de sats fondea; el comprador paga fiat fuera de la app.{'\n'}
          4. El vendedor libera; si no lo hace, el escrow vuelve tras el
          timeout.
        </Muted>
      </Card>

      <Card>
        <Text style={styles.warnTitle}>Sin árbitro</Text>
        <Muted>
          En esta versión el vendedor de sats controla la liberación. No hay
          mediador ni garantía si el comprador paga fiat y el vendedor no
          libera. Es un prototipo educativo, no producción.
        </Muted>
      </Card>

      {hasWallet ? (
        <Button
          label="Desbloquear billetera"
          onPress={() => router.push('/unlock')}
        />
      ) : (
        <>
          <Button
            label="Crear billetera"
            onPress={() => router.push('/create')}
          />
          <Button
            label="Restaurar con frase"
            variant="secondary"
            onPress={() => router.push('/restore')}
          />
        </>
      )}

      {status === 'unlocked' ? (
        <Button
          label="Ir al libro de órdenes"
          variant="secondary"
          onPress={() => router.replace('/')}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { gap: 10, marginBottom: 6 },
  badge: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  warnTitle: { color: colors.danger, fontSize: 15, fontWeight: '700' },
});
