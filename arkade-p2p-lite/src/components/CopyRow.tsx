import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Button, colors } from './ui';

/**
 * Fila de solo lectura con botón COPIAR. Se usa para direcciones y para la
 * frase de recuperación en la pantalla de Cuenta.
 */
export function CopyRow({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    await Clipboard.setStringAsync(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value} selectable>
        {value}
      </Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      <Button
        label={copied ? 'COPIADO' : 'COPIAR'}
        variant="secondary"
        onPress={() => void onCopy()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 6 },
  label: {
    color: colors.muted,
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  value: { color: colors.text, fontSize: 12, lineHeight: 18 },
  hint: { color: colors.muted, fontSize: 11, lineHeight: 16 },
});
