import { useRouter } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import {
  Button,
  Card,
  Muted,
  Screen,
  Subtitle,
  Title,
  colors,
} from '../components/ui';
import { AppHeader, BottomTabs } from '../components/AppHeader';
import { TestnetBanner } from '../components/TestnetBanner';
import { NETWORK } from '../constants/network';
import { escrowProgramHash } from '../lib/escrow/provider';

export default function AboutScreen() {
  const router = useRouter();

  return (
    <Screen header={<AppHeader active="about" />} footer={<BottomTabs active="about" />}>
      
      <Title>Acerca de</Title>
      <Subtitle>
        Intercambio P2P de sats por moneda fiat con escrow en Arkade y
        coordinación por Nostr. Solo cliente: no hay servidor propio ni árbitro.
      </Subtitle>

      <TestnetBanner />

      <Card>
        <Text style={styles.heading}>Cómo funciona</Text>
        <Muted>
          El vendedor de sats publica una orden y deja una dirección de reembolso.
          Quien la toma deja su dirección de cobro. Con esos datos se deriva un
          contrato de escrow: el vendedor envía los sats desde su propia
          billetera, el comprador paga el fiat fuera de la app y avisa, y el
          vendedor libera los sats.
        </Muted>
        <Muted>
          Si el vendedor no libera, tras el timeout el escrow puede devolverle
          los sats al vendedor. Liberar y cancelar compiten: gana el primer gasto
          que acepte el operador.
        </Muted>
      </Card>

      <Card>
        <Text style={styles.heading}>Sin custodia ni árbitro</Text>
        <Muted>
          Las claves se generan y se quedan en el dispositivo. La app no guarda
          sats: solo firma la liberación del contrato. En esta versión nadie
          media en una disputa; el riesgo es tuyo.
        </Muted>
      </Card>

      <Card>
        <Text style={styles.heading}>Tasas y reputación</Text>
        <Muted>
          La tasa BTC/fiat viene de Yadio y se guarda una hora; solo ayuda a
          calcular sats. El precio de la orden queda fijo al publicar.
        </Muted>
        <Muted>
          La reputación son valoraciones 1–5 firmadas en Nostr entre las partes
          de un comercio terminado. Es una señal social: no hay árbitro, las
          identidades son gratis y no garantiza el pago fiat. Por eso se muestra
          el número de valoraciones y de contrapartes, no solo la media.
        </Muted>
      </Card>

      <Card>
        <Text style={styles.heading}>Red</Text>
        <Text style={styles.mono}>{NETWORK.name}</Text>
        <Text style={styles.mono}>{NETWORK.operatorUrl}</Text>
        <Text style={styles.mono}>{NETWORK.emulatorUrl}</Text>
        <Text style={styles.label}>Programa de escrow</Text>
        <Text style={styles.mono}>{escrowProgramHash()}</Text>
      </Card>

      <Button
        label="Volver al libro"
        variant="secondary"
        onPress={() => router.replace('/')}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { color: colors.text, fontSize: 15, fontWeight: '700' },
  mono: { color: colors.muted, fontSize: 11, lineHeight: 16 },
  label: {
    color: colors.muted,
    fontSize: 11,
    textTransform: 'uppercase',
    marginTop: 6,
  },
});
