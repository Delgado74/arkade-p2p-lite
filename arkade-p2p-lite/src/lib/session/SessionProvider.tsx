/**
 * Sesión en memoria de la app. Mientras está desbloqueada contiene la
 * mnemónica y la clave de firma; al bloquear se descartan y se cierran las
 * conexiones. Nada de esto se persiste.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { getExecutor } from '../storage/db';
import {
  createLocalWallet,
  getWalletProfile,
  saveWalletProfile,
  unlockWithBiometrics,
  unlockWithPassphrase,
  walletFromMnemonic,
  type UnlockedWallet,
} from '../identity/wallet';
import { createNostrClient, type NostrClient } from '../nostr/client';
import { openArkadeSession, type ArkadeSession } from '../arkade/session';
import {
  loadSettings,
  saveSettings,
  type AppSettings,
} from '../settings';
import {
  disableQuickUnlock,
  enableQuickUnlock,
  hasStoredWallet,
  loadMnemonicQuick,
} from '../storage/secureVault';
import { applyIncomingEvent } from '../trade/events';
import { reconcileTrades } from '../trade/recovery';
import { flushOutbox, persistSignedEvent } from '../nostr/outbox';
import { resolveArbiterList } from '../arbiters/list';

export type SessionStatus = 'loading' | 'locked' | 'unlocked';

type SessionState = {
  status: SessionStatus;
  hasWallet: boolean;
  wallet: UnlockedWallet | null;
  nostr: NostrClient | null;
  arkade: ArkadeSession | null;
  address: string;
  settings: AppSettings;
  connectionError: string | null;
  /** Último fallo al procesar un mensaje de la contraparte. */
  syncError: string | null;
};

type SessionContextValue = SessionState & {
  unlock: (passphrase: string) => Promise<void>;
  unlockBiometrics: () => Promise<void>;
  setupWallet: (input: {
    mnemonic: string;
    passphrase: string;
    useBiometrics?: boolean;
    backupConfirmed: boolean;
  }) => Promise<void>;
  confirmBackup: () => Promise<void>;
  updateSettings: (settings: AppSettings) => Promise<AppSettings>;
  lock: () => void;
};

const EMPTY_SETTINGS: AppSettings = {
  relays: [],
  defaultCurrency: 'CUP',
  tradeTimeoutSeconds: 1800,
  orderExpiryMinutes: 60,
  requireUnlock: false,
  autoLockSeconds: 600,
};

const SessionContext = createContext<SessionContextValue | null>(null);

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Error inesperado.';

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({
    status: 'loading',
    hasWallet: false,
    wallet: null,
    nostr: null,
    arkade: null,
    address: '',
    settings: EMPTY_SETTINGS,
    connectionError: null,
    syncError: null,
  });
  const current = useRef(state);
  useEffect(() => {
    current.current = state;
  }, [state]);

  const hydrate = useCallback(
    async (wallet: UnlockedWallet, backupConfirmed: boolean) => {
      const db = await getExecutor();
      const settings = await loadSettings(db);
      const profile = await getWalletProfile(db);
      if (!settings.requireUnlock) {
        await enableQuickUnlock(wallet.mnemonic).catch(() => undefined);
      }
      const nostr = createNostrClient({
        secretKey: wallet.nostr.secretKey,
        pubkey: wallet.nostr.pubkey,
        relays: settings.relays,
        onUndelivered: event => persistSignedEvent(db, event),
      });

      let arkade: ArkadeSession | null = null;
      let address = profile?.arkadeAddress ?? '';
      let connectionError: string | null = null;
      try {
        arkade = await openArkadeSession(wallet.arkade);
        address = await arkade.wallet.getAddress();
      } catch (error) {
        // Sin red se puede desbloquear igual; la UI reintenta al reconectar.
        connectionError = errorMessage(error);
      }

      await saveWalletProfile(db, {
        nostrPubkey: wallet.nostr.pubkey,
        arkadePubkey: wallet.arkadePubkey,
        arkadeAddress: address,
        backupConfirmed,
      });

      setState({
        status: 'unlocked',
        hasWallet: true,
        wallet,
        nostr,
        arkade,
        address,
        settings,
        connectionError,
        syncError: null,
      });

      if (arkade) {
        // Reconciliación en segundo plano: no bloquea la apertura de la app y
        // los errores de red quedan en el resumen, sin loguear secretos.
        void (async () => {
          await flushOutbox({ db, nostr });
          await resolveArbiterList(db, () => nostr.fetchArbiterLists());
          await reconcileTrades({
            db,
            client: arkade.client,
            nostr,
            wallet,
            address,
            settings,
            arkadeWallet: arkade.wallet,
          });
        })().catch(() => undefined);
      } else {
        void resolveArbiterList(db, () => nostr.fetchArbiterLists()).catch(
          () => undefined
        );
      }
    },
    []
  );

  const bootstrap = useCallback(async () => {
    try {
      const stored = await hasStoredWallet();
      const db = await getExecutor();
      const settings = await loadSettings(db);
      if (stored && !settings.requireUnlock) {
        // Sin bloqueo de pantalla: se abre directo con la copia rápida del
        // almacén seguro. Si no existe (p. ej. se actualizó desde una versión
        // anterior), se pide la passphrase una última vez.
        const mnemonic = await loadMnemonicQuick();
        if (mnemonic) {
          await hydrate(await walletFromMnemonic(mnemonic), true);
          return;
        }
      }
      setState(prev => ({
        ...prev,
        status: 'locked',
        hasWallet: stored,
        settings,
      }));
    } catch {
      setState(prev => ({ ...prev, status: 'locked', hasWallet: false }));
    }
  }, [hydrate]);

  useEffect(() => {
    // Carga inicial asíncrona desde SecureStore/SQLite; no hay estado
    // derivable durante el render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void bootstrap();
  }, [bootstrap]);

  const unlock = useCallback(
    async (passphrase: string) => {
      const wallet = await unlockWithPassphrase(passphrase);
      await hydrate(wallet, false);
    },
    [hydrate]
  );

  const unlockBiometrics = useCallback(async () => {
    const wallet = await unlockWithBiometrics();
    await hydrate(wallet, false);
  }, [hydrate]);

  const setupWallet = useCallback(
    async (input: {
      mnemonic: string;
      passphrase: string;
      useBiometrics?: boolean;
      backupConfirmed: boolean;
    }) => {
      const wallet = await createLocalWallet({
        mnemonic: input.mnemonic,
        passphrase: input.passphrase,
        useBiometrics: input.useBiometrics,
      });
      await hydrate(wallet, input.backupConfirmed);
    },
    [hydrate]
  );

  const confirmBackup = useCallback(async () => {
    const active = current.current;
    if (active.status !== 'unlocked' || !active.wallet) return;
    const db = await getExecutor();
    await saveWalletProfile(db, {
      nostrPubkey: active.wallet.nostr.pubkey,
      arkadePubkey: active.wallet.arkadePubkey,
      arkadeAddress: active.address,
      backupConfirmed: true,
    });
  }, []);

  const updateSettings = useCallback(async (next: AppSettings) => {
    const db = await getExecutor();
    const saved = await saveSettings(db, next);
    const prev = current.current;
    if (saved.requireUnlock) {
      await disableQuickUnlock();
    } else if (prev.wallet) {
      await enableQuickUnlock(prev.wallet.mnemonic).catch(() => undefined);
    }
    let nostr = prev.nostr;
    if (prev.wallet && prev.nostr) {
      if (
        prev.settings.relays.length !== saved.relays.length ||
        prev.settings.relays.some((relay, index) => relay !== saved.relays[index])
      ) {
        prev.nostr.close();
        nostr = createNostrClient({
          secretKey: prev.wallet.nostr.secretKey,
          pubkey: prev.wallet.nostr.pubkey,
          relays: saved.relays,
          onUndelivered: event => persistSignedEvent(db, event),
        });
      }
    }
    setState(prevState => ({ ...prevState, settings: saved, nostr }));
    return saved;
  }, []);

  const lock = useCallback(() => {
    const prev = current.current;
    if (prev.status === 'unlocked') {
      // Un bloqueo manual exige la passphrase la próxima vez, aunque el
      // bloqueo de pantalla esté desactivado; se restaura al desbloquear.
      void disableQuickUnlock();
      prev.nostr?.close();
      prev.arkade?.close().catch(() => undefined);
    }
    setState({
      status: 'locked',
      hasWallet: prev.hasWallet,
      wallet: null,
      nostr: null,
      arkade: null,
      address: '',
      settings: prev.settings,
      connectionError: null,
      syncError: null,
    });
  }, []);

  // Coordinador de DMs: responde a takes y terms mientras la app está
  // desbloqueada, aunque el usuario esté en otra pantalla.
  useEffect(() => {
    if (state.status !== 'unlocked' || !state.nostr || !state.arkade) {
      return;
    }
    const subscription = state.nostr.subscribeDirectMessages(rumor => {
      const active = current.current;
      if (
        active.status !== 'unlocked' ||
        !active.nostr ||
        !active.arkade ||
        !active.wallet
      ) {
        return;
      }
      void (async () => {
        const db = await getExecutor();
        await applyIncomingEvent(
          {
            db,
            client: active.arkade!.client,
            nostr: active.nostr!,
            wallet: active.wallet!,
            address: active.address,
            settings: active.settings,
            arkadeWallet: active.arkade!.wallet,
          },
          rumor
        );
        if (current.current.syncError) {
          setState(prev => (prev.syncError ? { ...prev, syncError: null } : prev));
        }
      })().catch(caught => {
        // Guarda el motivo para mostrarlo en la UI; nunca incluye secretos.
        const message =
          caught instanceof Error
            ? caught.message
            : 'No se pudo procesar un mensaje de la contraparte.';
        setState(prev => ({ ...prev, syncError: message }));
      });
    });
    return () => subscription.close();
  }, [state.status, state.nostr, state.arkade]);

  // Reintenta el outbox mientras la sesión está desbloqueada.
  useEffect(() => {
    if (state.status !== 'unlocked' || !state.nostr) return;
    const tick = async () => {
      const active = current.current;
      if (active.status !== 'unlocked' || !active.nostr) return;
      const db = await getExecutor();
      await flushOutbox({ db, nostr: active.nostr });
    };
    void tick().catch(() => undefined);
    const timer = setInterval(() => {
      void tick().catch(() => undefined);
    }, 30_000);
    return () => clearInterval(timer);
  }, [state.status, state.nostr]);

  const backgroundedAt = useRef<number | null>(null);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'background' || next === 'inactive') {
        backgroundedAt.current = Date.now();
        return;
      }
      if (next === 'active') {
        const leftAt = backgroundedAt.current;
        backgroundedAt.current = null;
        const behavior = current.current;
        if (
          leftAt &&
          behavior.status === 'unlocked' &&
          behavior.settings.requireUnlock &&
          Date.now() - leftAt >= behavior.settings.autoLockSeconds * 1000
        ) {
          lock();
        }
      }
    });
    return () => subscription.remove();
  }, [lock]);

  const value = useMemo<SessionContextValue>(
    () => ({
      ...state,
      unlock,
      unlockBiometrics,
      setupWallet,
      confirmBackup,
      updateSettings,
      lock,
    }),
    [
      state,
      unlock,
      unlockBiometrics,
      setupWallet,
      confirmBackup,
      updateSettings,
      lock,
    ]
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error('useSession debe usarse dentro de SessionProvider.');
  }
  return value;
}

/** Espera a que la bóveda termine de cargar antes de redirigir. */
export function useSessionReady(): boolean {
  return useSession().status !== 'loading';
}

export { walletFromMnemonic };
