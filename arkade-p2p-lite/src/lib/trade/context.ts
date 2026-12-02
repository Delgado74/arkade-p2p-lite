/**
 * Contexto compartido por las acciones de comercio. Reúne la sesión
 * desbloqueada, la base local y el transporte Nostr sin acoplarlo a una
 * pantalla concreta.
 */
import type { Arkade, Wallet } from '@arkade-os/sdk';
import type { EscrowAgreement } from '../escrow/agreement';
import type { UnlockedWallet } from '../identity/wallet';
import type { NostrClient } from '../nostr/client';
import type { AppSettings } from '../settings';
import type { SqlExecutor } from '../storage/migrations';
import type { TradeRow } from '../storage/repositories';

export type TradeContext = {
  db: SqlExecutor;
  client: Arkade;
  nostr: NostrClient;
  wallet: UnlockedWallet;
  address: string;
  settings: AppSettings;
  /**
   * Billetera de la sesión. Solo la necesitan el fondeo y la liberación; las
   * pruebas de coordinación pueden omitirla porque no mueven sats.
   */
  arkadeWallet?: Wallet;
};

export type DerivedTrade = {
  trade: TradeRow;
  agreement: EscrowAgreement;
  address: string;
  parametersHash: string;
};
