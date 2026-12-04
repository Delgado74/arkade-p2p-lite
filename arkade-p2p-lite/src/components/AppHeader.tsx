import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { colors } from './ui';

export type AppSection =
  | 'book'
  | 'operations'
  | 'chat'
  | 'account'
  | 'settings'
  | 'about';

const TABS: { key: AppSection; label: string; href: string }[] = [
  { key: 'book', label: 'LIBRO', href: '/' },
  { key: 'operations', label: 'OPERACIONES', href: '/operations' },
  { key: 'chat', label: 'CHAT', href: '/messages' },
];

const MENU: { key: AppSection; label: string; description: string; href: string }[] =
  [
    { key: 'account', label: 'Cuenta', description: 'Seed y direcciones', href: '/account' },
    {
      key: 'settings',
      label: 'Configuración',
      description: 'Bloqueo, relays, red',
      href: '/settings',
    },
    { key: 'about', label: 'Acerca de', description: 'Qué es esta app', href: '/about' },
  ];

/**
 * Barra superior con las tres secciones principales y un menú lateral con
 * Cuenta, Configuración y Acerca de. Sin librerías de navegación extra.
 */
export function AppHeader({ active }: { active: AppSection }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <View style={styles.container}>
      <View style={styles.bar}>
        {TABS.map(tab => (
          <Pressable
            key={tab.key}
            onPress={() => router.replace(tab.href)}
            style={[styles.tab, active === tab.key && styles.tabActive]}
            accessibilityRole="tab"
          >
            <Text
              style={[styles.tabText, active === tab.key && styles.tabTextActive]}
            >
              {tab.label}
            </Text>
          </Pressable>
        ))}
        <Pressable
          onPress={() => setOpen(true)}
          style={styles.menuButton}
          accessibilityLabel="Abrir menú"
          accessibilityRole="button"
        >
          <Text style={styles.menuIcon}>☰</Text>
        </Pressable>
      </View>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <View style={styles.drawer}>
            <Text style={styles.drawerTitle}>MENÚ</Text>
            {MENU.map(item => (
              <Pressable
                key={item.key}
                style={[styles.item, active === item.key && styles.itemActive]}
                onPress={() => go(item.href)}
              >
                <Text style={styles.itemLabel}>{item.label}</Text>
                <Text style={styles.itemDescription}>{item.description}</Text>
              </Pressable>
            ))}
            <Pressable style={styles.item} onPress={() => setOpen(false)}>
              <Text style={styles.close}>Cerrar</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginBottom: 4 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: 10,
  },
  tab: { flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: 'center' },
  tabActive: { backgroundColor: colors.cardAlt },
  tabText: { color: colors.muted, fontSize: 11, fontWeight: '700' },
  tabTextActive: { color: colors.accent },
  menuButton: {
    width: 34,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuIcon: { color: colors.text, fontSize: 16 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  drawer: {
    width: 270,
    maxWidth: '80%',
    backgroundColor: colors.card,
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
    padding: 18,
    gap: 6,
  },
  drawerTitle: {
    color: colors.muted,
    fontSize: 11,
    letterSpacing: 1,
    marginBottom: 8,
  },
  item: { paddingVertical: 12, paddingHorizontal: 10, borderRadius: 10, gap: 2 },
  itemActive: { backgroundColor: colors.cardAlt },
  itemLabel: { color: colors.text, fontSize: 16, fontWeight: '600' },
  itemDescription: { color: colors.muted, fontSize: 11 },
  close: { color: colors.muted, fontSize: 14 },
});
