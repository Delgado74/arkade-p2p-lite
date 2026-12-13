/**
 * Componentes visuales mínimos. No usan WebView ni HTML: solo primitivas de
 * React Native, para que ningún secreto toque un motor de navegador.
 */
import { useRef, useState, type ElementRef, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export const colors = {
  background: '#0B0E11',
  card: '#141A21',
  cardAlt: '#1B232C',
  border: '#26313D',
  text: '#F4F7FA',
  muted: '#93A1B0',
  accent: '#F2A900',
  accentText: '#0B0E11',
  success: '#3DDC97',
  danger: '#FF6B6B',
};

export function Screen({
  children,
  scroll = true,
  header,
  footer,
  floating,
  scrollToEnd = false,
}: {
  children: ReactNode;
  scroll?: boolean;
  /** Cabecera fija arriba, fuera del ScrollView. */
  header?: ReactNode;
  /** Barra fija al pie, fuera del ScrollView (menú inferior). */
  footer?: ReactNode;
  /** Elemento flotante sobre el contenido, p. ej. un FAB. */
  floating?: ReactNode;
  /** Mantiene el scroll al final (útil para chats). */
  scrollToEnd?: boolean;
}) {
  const scrollRef = useRef<ElementRef<typeof ScrollView>>(null);
  const content = <View style={styles.inner}>{children}</View>;
  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 60 : 0}
      >
        {header ? <View style={styles.header}>{header}</View> : null}
        {scroll ? (
          <ScrollView
            ref={scrollRef}
            style={styles.flex}
            contentContainerStyle={scrollToEnd ? styles.scrollChat : styles.scroll}
            onContentSizeChange={() => {
              if (scrollToEnd) {
                scrollRef.current?.scrollToEnd({ animated: true });
              }
            }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            automaticallyAdjustKeyboardInsets
          >
            {content}
          </ScrollView>
        ) : (
          <View style={styles.flex}>{content}</View>
        )}
        {footer}
        {floating ? (
          <View pointerEvents="box-none" style={styles.floating}>
            {floating}
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={styles.title}>{children}</Text>;
}

export function Subtitle({ children }: { children: ReactNode }) {
  return <Text style={styles.subtitle}>{children}</Text>;
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

export function Row({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

export function Label({ children }: { children: ReactNode }) {
  return <Text style={styles.label}>{children}</Text>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <Text style={styles.muted}>{children}</Text>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <Text style={styles.error}>{children}</Text>;
}

export function Field({ style, ...props }: TextInputProps) {
  // `style` se separa del resto para que las pantallas puedan añadir alto sin
  // perder fondo, borde y color de texto (si se esparce al final lo sobrescribe
  // y el texto queda oscuro sobre oscuro).
  return (
    <TextInput
      placeholderTextColor={colors.muted}
      selectionColor={colors.accent}
      cursorColor={colors.accent}
      {...props}
      style={[styles.input, style]}
      autoCapitalize="none"
      autoCorrect={false}
    />
  );
}

/** Campo de contraseña/passphrase con botón para mostrar u ocultar el texto. */
export function PasswordField({
  style,
  ...props
}: Omit<TextInputProps, 'secureTextEntry'>) {
  const [visible, setVisible] = useState(false);
  return (
    <View style={styles.passwordRow}>
      <TextInput
        placeholderTextColor={colors.muted}
        selectionColor={colors.accent}
        cursorColor={colors.accent}
        {...props}
        secureTextEntry={!visible}
        style={[styles.input, styles.passwordInput, style]}
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={visible ? 'Ocultar passphrase' : 'Mostrar passphrase'}
        onPress={() => setVisible(prev => !prev)}
        style={styles.eyeButton}
      >
        <Text style={styles.eyeLabel}>{visible ? 'Ocultar' : 'Mostrar'}</Text>
      </Pressable>
    </View>
  );
}

export function Button({
  label,
  onPress,
  disabled,
  variant = 'primary',
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'secondary' | 'danger';
}) {
  const style =
    variant === 'primary'
      ? styles.primary
      : variant === 'danger'
        ? styles.dangerButton
        : styles.secondary;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        style,
        (pressed || disabled) && styles.buttonPressed,
      ]}
    >
      <Text
        style={
          variant === 'secondary' ? styles.secondaryLabel : styles.buttonLabel
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function Choice<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <Row>
      {options.map(option => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            style={[styles.choice, active && styles.choiceActive]}
          >
            <Text
              style={active ? styles.choiceLabelActive : styles.choiceLabel}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </Row>
  );
}

export function Loading() {
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.accent} />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 6 },
  scroll: { padding: 20, paddingBottom: 120, flexGrow: 1 },
  scrollChat: { padding: 20, paddingBottom: 12, flexGrow: 1 },
  floating: { position: 'absolute', right: 20, bottom: 70 },
  inner: { flex: 1, gap: 14 },
  title: { color: colors.text, fontSize: 26, fontWeight: '700' },
  subtitle: { color: colors.muted, fontSize: 15, lineHeight: 22 },
  card: {
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    gap: 10,
  },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  label: { color: colors.muted, fontSize: 12, textTransform: 'uppercase' },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  error: { color: colors.danger, fontSize: 13, lineHeight: 18 },
  input: {
    backgroundColor: colors.cardAlt,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 15,
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  passwordInput: {
    flex: 1,
  },
  eyeButton: {
    backgroundColor: colors.cardAlt,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  eyeLabel: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '600',
  },
  button: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  primary: { backgroundColor: colors.accent },
  secondary: { backgroundColor: colors.cardAlt, borderWidth: 1, borderColor: colors.border },
  dangerButton: { backgroundColor: colors.danger },
  buttonPressed: { opacity: 0.6 },
  buttonLabel: { color: colors.accentText, fontWeight: '700', fontSize: 15 },
  secondaryLabel: { color: colors.text, fontWeight: '600', fontSize: 15 },
  choice: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    backgroundColor: colors.card,
  },
  choiceActive: { backgroundColor: colors.accent, borderColor: colors.accent },
  choiceLabel: { color: colors.text, fontSize: 14 },
  choiceLabelActive: { color: colors.accentText, fontSize: 14, fontWeight: '700' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
