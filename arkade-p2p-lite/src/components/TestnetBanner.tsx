import { StyleSheet, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { colors } from './ui';

/** Recordatorio permanente de que el APK no toca mainnet ni dinero real. */
export function TestnetBanner() {
  const version = Constants.expoConfig?.version ?? '';
  return (
    <View style={styles.banner}>
      <Text style={styles.badge}>
        MUTINYNET{version ? ` · v${version}` : ''}
      </Text>
      <Text style={styles.text}>
        Prototipo educativo. No uses fondos reales. Sin árbitro en esta versión.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: '#2A1F06',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#5C4308',
    padding: 10,
    gap: 4,
  },
  badge: {
    color: colors.accent,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
  text: { color: '#E7D5A8', fontSize: 12, lineHeight: 17 },
});
