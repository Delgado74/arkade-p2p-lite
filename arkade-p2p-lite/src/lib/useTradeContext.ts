import { useCallback } from 'react';
import { useSession } from './session/SessionProvider';
import { getExecutor } from './storage/db';
import type { TradeContext } from './trade/context';

/**
 * Construye el contexto de comercio (sesión + SQLite) desde una pantalla.
 * Devuelve `null` si falta la conexión con el operador.
 */
export function useTradeContext(): () => Promise<TradeContext | null> {
  const { wallet, nostr, arkade, address, settings } = useSession();
  return useCallback(async () => {
    if (!wallet || !nostr || !arkade) return null;
    const db = await getExecutor();
    return {
      db,
      client: arkade.client,
      nostr,
      wallet,
      address,
      settings,
      arkadeWallet: arkade.wallet,
    };
  }, [wallet, nostr, arkade, address, settings]);
}
