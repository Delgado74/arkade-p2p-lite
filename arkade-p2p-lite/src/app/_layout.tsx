import { useEffect } from 'react';
import * as SplashScreen from 'expo-splash-screen';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider, useSession } from '../lib/session/SessionProvider';
import { mark } from '../lib/perf';

// Mantiene el splash nativo hasta que la sesión se resuelve, para no mostrar la
// pantalla de "cargando" durante el trabajo local del arranque.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

mark('layout:module');

/** Oculta el splash cuando la sesión deja de estar cargando (o a los 4 s). */
function SplashGate() {
  const { status } = useSession();

  useEffect(() => {
    if (status === 'loading') return;
    mark('splash:hide', { status });
    void SplashScreen.hideAsync().catch(() => undefined);
  }, [status]);

  // Red de seguridad: si el almacén seguro o SQLite se cuelgan, no dejar el
  // splash tapando la app para siempre.
  useEffect(() => {
    const timer = setTimeout(() => {
      mark('splash:hide:timeout');
      void SplashScreen.hideAsync().catch(() => undefined);
    }, 4_000);
    return () => clearTimeout(timer);
  }, []);

  return null;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <SplashGate />
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false }} />
      </SessionProvider>
    </SafeAreaProvider>
  );
}
