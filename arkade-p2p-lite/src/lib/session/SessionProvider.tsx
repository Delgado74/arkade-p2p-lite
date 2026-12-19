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
import { mark } from '../perf';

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
  /** Reintenta abrir Arkade si la primera conexión falló. */
  reconnectArkade: () => Promise<void>;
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

  // Generación de sesión: invalida aperturas de Arkade en vuelo al bloquear o
  // volver a desbloquear. `arkadePending` evita duplicar el intento actual y
  // `arkadeQueue` serializa las aperturas para no solapar dos wallets sobre el
  // mismo SQLite.
  const generation = useRef(0);
  const arkadePending = useRef<number | null>(null);
  const arkadeQueue = useRef<Promise<void>>(Promise.resolve());
  const lastArkadeAttempt = useRef(0);
  const dmMarked = useRef(false);

  const openArkadeFor = useCallback(
    async (
      token: number,
      wallet: UnlockedWallet,
      nostr: NostrClient,
      settings: AppSettings
    ) => {
      const db = await getExecutor();
      if (generation.current !== token) return;
      // Un reintento manual limpia el error anterior para mostrar "conectando".
      setState(prev =>
        prev.status === 'unlocked' && prev.connectionError
          ? { ...prev, connectionError: null }
          : prev
      );
      mark('arkade:open:start');
      let arkade: ArkadeSession | null = null;
      try {
        arkade = await openArkadeSession(wallet.arkade);
        if (generation.current !== token) {
          await arkade.close().catch(() => undefined);
          mark('arkade:open:stale');
          return;
        }
        const address = await arkade.wallet.getAddress();
        if (generation.current !== token) {
          await arkade.close().catch(() => undefined);
          mark('arkade:open:stale');
          return;
        }
        mark('arkade:open:done');
        setState(prev =>
          generation.current === token
            ? { ...prev, arkade, address, connectionError: null }
            : prev
        );
        // Solo se actualiza la dirección; `backup_confirmed_at` se conserva.
        await saveWalletProfile(db, {
          nostrPubkey: wallet.nostr.pubkey,
          arkadePubkey: wallet.arkadePubkey,
          arkadeAddress: address,
        }).catch(() => undefined);
        // Si se bloqueó durante la escritura, la sesión ya se cerró en `lock`.
        if (generation.current !== token) return;

        mark('bg:reconcile:start');
        void reconcileTrades({
          db,
          client: arkade.client,
          nostr,
          wallet,
          address,
          settings,
          arkadeWallet: arkade.wallet,
        })
          .then(() => mark('bg:reconcile:done'))
          .catch(() => undefined);
      } catch (error) {
        // Si falló después de crear la wallet, no dejar la conexión abierta.
        if (arkade) await arkade.close().catch(() => undefined);
        mark('arkade:open:error', errorMessage(error));
        if (generation.current !== token) return;
        setState(prev =>
          prev.status === 'unlocked'
            ? { ...prev, connectionError: errorMessage(error) }
            : prev
        );
      }
    },
    []
  );

  /**
   * Encola la apertura de Arkade sin bloquear el desbloqueo. Si el usuario
   * bloquea o vuelve a desbloquear mientras tanto, la sesión que resuelva
   * tarde se cierra en vez de adjuntarse.
   */
  const startArkade = useCallback(
    (
      token: number,
      wallet: UnlockedWallet,
      nostr: NostrClient,
      settings: AppSettings
    ) => {
      if (arkadePending.current === token) return;
      arkadePending.current = token;
      lastArkadeAttempt.current = Date.now();
      const task = arkadeQueue.current
        .catch(() => undefined)
        .then(async () => {
          if (generation.current !== token) return;
          await openArkadeFor(token, wallet, nostr, settings);
        })
        .finally(() => {
          if (arkadePending.current === token) arkadePending.current = null;
        });
      arkadeQueue.current = task.catch(() => undefined);
    },
    [openArkadeFor]
  );

  const hydrate = useCallback(
    async (
      wallet: UnlockedWallet,
      backupConfirmed: boolean,
      opts: { settings?: AppSettings; quickReady?: boolean } = {}
    ) => {
      const token = ++generation.current;
      dmMarked.current = false;
      const db = await getExecutor();
      const settings = opts.settings ?? (await loadSettings(db));
      const profile = await getWalletProfile(db);
      const nostr = createNostrClient({
        secretKey: wallet.nostr.secretKey,
        pubkey: wallet.nostr.pubkey,
        relays: settings.relays,
        onUndelivered: event => persistSignedEvent(db, event),
      });
      const address = profile?.arkadeAddress ?? '';

      // La UI se abre ya con la dirección cacheada; Arkade se conecta aparte.
      setState({
        status: 'unlocked',
        hasWallet: true,
        wallet,
        nostr,
        arkade: null,
        address,
        settings,
        connectionError: null,
        syncError: null,
      });
      mark('session:unlocked');

      // La quick key solo se escribe si no se acaba de leer del almacén.
      if (!settings.requireUnlock && !opts.quickReady) {
        mark('quickkey:write:start');
        void enableQuickUnlock(wallet.mnemonic)
          .then(() => mark('quickkey:write:done'))
          .catch(() => undefined);
      }

      // El perfil solo se reescribe si cambió algo relevante.
      if (
        !profile ||
        profile.nostrPubkey !== wallet.nostr.pubkey ||
        profile.arkadePubkey !== wallet.arkadePubkey ||
        (backupConfirmed && !profile.backupConfirmedAt)
      ) {
        await saveWalletProfile(db, {
          nostrPubkey: wallet.nostr.pubkey,
          arkadePubkey: wallet.arkadePubkey,
          arkadeAddress: address,
          backupConfirmed,
        });
        mark('profile:saved');
      }

      mark('bg:arbiters:start');
      void resolveArbiterList(db, () => nostr.fetchArbiterLists())
        .then(() => mark('bg:arbiters:done'))
        .catch(() => undefined);

      startArkade(token, wallet, nostr, settings);
    },
    [startArkade]
  );

  const bootstrap = useCallback(async () => {
    mark('bootstrap:start');
    try {
      const stored = await hasStoredWallet();
      mark('bootstrap:marker', { stored });
      const db = await getExecutor();
      const settings = await loadSettings(db);
      mark('bootstrap:settings');
      if (stored && !settings.requireUnlock) {
        // Sin bloqueo de pantalla: se abre directo con la copia rápida del
        // almacén seguro. Si no existe (p. ej. se actualizó desde una versión
        // anterior), se pide la passphrase una última vez.
        const mnemonic = await loadMnemonicQuick();
        mark('bootstrap:mnemonic', { found: Boolean(mnemonic) });
        if (mnemonic) {
          const wallet = await walletFromMnemonic(mnemonic);
          mark('bootstrap:derived');
          // La quick key se acaba de leer: no hay que reescribirla.
          await hydrate(wallet, true, { settings, quickReady: true });
          return;
        }
      }
      setState(prev => ({
        ...prev,
        status: 'locked',
        hasWallet: stored,
        settings,
      }));
      mark('bootstrap:locked', { hasWallet: stored });
    } catch (error) {
      mark('bootstrap:error', errorMessage(error));
      setState(prev => ({ ...prev, status: 'locked', hasWallet: false }));
    }
  }, [hydrate]);

  useEffect(() => {
    // Carga inicial asíncrona desde SecureStore/SQLite; no hay estado
    // derivable durante el render.
    void bootstrap();
  }, [bootstrap]);

  const unlock = useCallback(
    async (passphrase: string) => {
      mark('unlock:start');
      const wallet = await unlockWithPassphrase(passphrase);
      mark('unlock:decrypted');
      await hydrate(wallet, false);
    },
    [hydrate]
  );

  const unlockBiometrics = useCallback(async () => {
    mark('unlock:biometrics:start');
    const wallet = await unlockWithBiometrics();
    mark('unlock:decrypted');
    await hydrate(wallet, false);
  }, [hydrate]);

  const setupWallet = useCallback(
    async (input: {
      mnemonic: string;
      passphrase: string;
      useBiometrics?: boolean;
      backupConfirmed: boolean;
    }) => {
      mark('setup:start');
      const wallet = await createLocalWallet({
        mnemonic: input.mnemonic,
        passphrase: input.passphrase,
        useBiometrics: input.useBiometrics,
      });
      mark('setup:wallet:created');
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

  const reconnectArkade = useCallback(async () => {
    const active = current.current;
    if (active.status !== 'unlocked' || !active.wallet || !active.nostr) return;
    if (active.arkade) return;
    const token = generation.current;
    if (arkadePending.current === token) return;
    // Evita ráfagas cuando la app vuelve del segundo plano varias veces.
    if (Date.now() - lastArkadeAttempt.current < 5_000) return;
    mark('arkade:retry');
    startArkade(token, active.wallet, active.nostr, active.settings);
  }, [startArkade]);

  const lock = useCallback(() => {
    // Invalida cualquier apertura de Arkade que siga en vuelo.
    generation.current += 1;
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
      if (!dmMarked.current) {
        dmMarked.current = true;
        mark('dms:first-envelope');
      }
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
          return;
        }
        // Al volver del segundo plano, si Arkade sigue sin abrir, reintenta.
        if (behavior.status === 'unlocked' && !behavior.arkade) {
          void reconnectArkade();
        }
      }
    });
    return () => subscription.remove();
  }, [lock, reconnectArkade]);

  const value = useMemo<SessionContextValue>(
    () => ({
      ...state,
      unlock,
      unlockBiometrics,
      setupWallet,
      confirmBackup,
      updateSettings,
      reconnectArkade,
      lock,
    }),
    [
      state,
      unlock,
      unlockBiometrics,
      setupWallet,
      confirmBackup,
      updateSettings,
      reconnectArkade,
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
