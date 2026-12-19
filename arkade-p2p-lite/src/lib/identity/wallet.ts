/**
 * Identidad local de la billetera. Reúne la mnemónica (solo en memoria), la
 * clave Nostr y la identidad Arkade, y guarda únicamente datos públicos en
 * SQLite.
 */
import type { Identity } from '@arkade-os/sdk';
import {
  arkadeIdentityFromMnemonic,
  nostrIdentityFromMnemonic,
  type NostrIdentity,
} from '../nostr/identity';
import {
  createWalletSecrets,
  generateWalletMnemonic,
  loadMnemonicWithBiometrics,
  loadMnemonicWithPassphrase,
  normalizeMnemonic,
} from '../storage/secureVault';
import { toHex } from '../crypto/hash';
import type { SqlExecutor } from '../storage/migrations';
import { nowIso } from '../storage/repositories';
import { mark, now } from '../perf';

export type UnlockedWallet = {
  mnemonic: string;
  nostr: NostrIdentity;
  arkade: Identity;
  arkadePubkey: string;
};

export type WalletProfile = {
  id: string;
  nostrPubkey: string;
  arkadePubkey: string;
  arkadeAddress: string;
  backupConfirmedAt: string | null;
};

/** Deriva ambas identidades de la misma mnemónica. No persiste nada. */
export async function walletFromMnemonic(
  mnemonic: string
): Promise<UnlockedWallet> {
  const startedAt = now();
  const phrase = normalizeMnemonic(mnemonic);
  const nostr = nostrIdentityFromMnemonic(phrase);
  const arkade = arkadeIdentityFromMnemonic(phrase);
  const arkadePubkey = toHex(await arkade.xOnlyPublicKey());
  mark('identity:derived', { ms: Math.round(now() - startedAt) });
  return { mnemonic: phrase, nostr, arkade, arkadePubkey };
}

export async function createLocalWallet(input: {
  mnemonic: string;
  passphrase: string;
  useBiometrics?: boolean;
}): Promise<UnlockedWallet> {
  await createWalletSecrets(input);
  return walletFromMnemonic(input.mnemonic);
}

export async function unlockWithPassphrase(
  passphrase: string
): Promise<UnlockedWallet> {
  const mnemonic = await loadMnemonicWithPassphrase(passphrase);
  return walletFromMnemonic(mnemonic);
}

export async function unlockWithBiometrics(): Promise<UnlockedWallet> {
  const mnemonic = await loadMnemonicWithBiometrics();
  return walletFromMnemonic(mnemonic);
}

export function newWalletMnemonic(): string {
  return generateWalletMnemonic();
}

export async function saveWalletProfile(
  db: SqlExecutor,
  input: {
    nostrPubkey: string;
    arkadePubkey: string;
    arkadeAddress: string;
    backupConfirmed?: boolean;
  }
): Promise<void> {
  const stamp = nowIso();
  await db.runAsync(
    'INSERT INTO wallet_profiles (id, nostr_pubkey, arkade_pubkey, ' +
      'arkade_address, created_at, backup_confirmed_at) ' +
      "VALUES ('primary', ?, ?, ?, ?, ?) " +
      'ON CONFLICT(id) DO UPDATE SET nostr_pubkey = excluded.nostr_pubkey, ' +
      'arkade_pubkey = excluded.arkade_pubkey, ' +
      'arkade_address = excluded.arkade_address, ' +
      'backup_confirmed_at = COALESCE(wallet_profiles.backup_confirmed_at, ' +
      'excluded.backup_confirmed_at)',
    [
      input.nostrPubkey,
      input.arkadePubkey,
      input.arkadeAddress,
      stamp,
      input.backupConfirmed ? stamp : null,
    ]
  );
}

type ProfileRow = {
  id: string;
  nostr_pubkey: string;
  arkade_pubkey: string;
  arkade_address: string;
  backup_confirmed_at: string | null;
};

export async function getWalletProfile(
  db: SqlExecutor
): Promise<WalletProfile | null> {
  const row = await db.getFirstAsync<ProfileRow>(
    "SELECT * FROM wallet_profiles WHERE id = 'primary'",
    []
  );
  if (!row) return null;
  return {
    id: row.id,
    nostrPubkey: row.nostr_pubkey,
    arkadePubkey: row.arkade_pubkey,
    arkadeAddress: row.arkade_address,
    backupConfirmedAt: row.backup_confirmed_at,
  };
}
