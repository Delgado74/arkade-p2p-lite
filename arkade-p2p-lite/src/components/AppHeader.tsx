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
 * Cabecera mínima con el botón de menú en la esquina superior izquierda. Las
 * tres secciones principales viven en una barra fija al pie (`BottomTabs`).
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
        <Pressable
          onPress={() => setOpen(true)}
          style={styles.menuButton}
          accessibilityLabel="Abrir menú"
          accessibilityRole="button"
        >
          <Text style={styles.menuIcon}>☰</Text>
        </Pressable>
        <Text style={styles.brand}>ARKADE P2P</Text>
        <View style={styles.menuSpacer} />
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

/** Barra inferior fija con LIBRO / OPERACIONES / CHAT. */
export function BottomTabs({ active }: { active: AppSection }) {
  const router = useRouter();
  return (
    <View style={styles.tabs}>
      {TABS.map(tab => (
        <Pressable
          key={tab.key}
          onPress={() => router.replace(tab.href)}
          style={[styles.tab, active === tab.key && styles.tabActive]}
          accessibilityRole="tab"
          accessibilityState={{ selected: active === tab.key }}
        >
          <Text
            style={[styles.tabText, active === tab.key && styles.tabTextActive]}
          >
            {tab.label}
          </Text>
          {active === tab.key ? <View style={styles.tabDot} /> : null}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginBottom: 2 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: 10,
  },
  brand: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
  menuButton: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuIcon: { color: colors.text, fontSize: 18 },
  menuSpacer: { width: 38 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    flexDirection: 'row',
    justifyContent: 'flex-start',
  },
  drawer: {
    width: 280,
    maxWidth: '82%',
    backgroundColor: colors.card,
    borderRightWidth: 1,
    borderRightColor: colors.border,
    padding: 18,
    paddingTop: 32,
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
  tabs: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.card,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  tab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 10,
  },
  tabActive: { backgroundColor: colors.cardAlt },
  tabText: { color: colors.muted, fontSize: 11, fontWeight: '700' },
  tabTextActive: { color: colors.accent },
  tabDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.accent,
  },
});
