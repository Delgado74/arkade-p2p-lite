/**
 * Sesión Arkade de la app. Una sola instancia mientras la billetera está
 * desbloqueada; al bloquear se cierra y se descarta.
 */
import {
  Arkade,
  EsploraProvider,
  Wallet,
  type Identity,
  type IContractManager,
} from '@arkade-os/sdk';
import {
  SQLiteContractRepository,
  SQLiteVirtualTxRepository,
  SQLiteWalletRepository,
} from '@arkade-os/sdk/repositories/sqlite';
import { NETWORK } from '../../constants/network';
import { assertSupportedNetwork } from '../networkGuard';
import { getSdkExecutor } from '../storage/db';

export type ArkadeSession = {
  wallet: Wallet;
  client: Arkade;
  contractManager: IContractManager;
  close: () => Promise<void>;
};

/**
 * Abre la billetera y el cliente de contratos contra el operador de mutinynet.
 * La identidad se mantiene solo en memoria; el vault decide cuándo existe.
 */
export async function openArkadeSession(
  identity: Identity
): Promise<ArkadeSession> {
  assertSupportedNetwork(NETWORK.name);

  const executor = await getSdkExecutor();
  const service = {
    operatorUrl: NETWORK.operatorUrl,
    emulatorUrl: NETWORK.emulatorUrl,
  };

  const wallet = await Wallet.create({
    identity,
    service,
    onchainProvider: new EsploraProvider(NETWORK.esploraUrl),
    storage: {
      walletRepository: new SQLiteWalletRepository(executor),
      contractRepository: new SQLiteContractRepository(executor),
      virtualTxRepository: new SQLiteVirtualTxRepository(executor),
      exitDataCapture: { mode: 'full', minExitWorthSats: 1000 },
    },
    // Sin liquidación automática en v0.1: el usuario controla cada paso.
    settlementConfig: false,
  });

  const contractManager = await wallet.getContractManager();
  const client = await Arkade.connect({
    service,
    identity,
    contractManager,
  });

  return {
    wallet,
    client,
    contractManager,
    close: async () => {
      client.dispose();
      await wallet.dispose();
    },
  };
}
