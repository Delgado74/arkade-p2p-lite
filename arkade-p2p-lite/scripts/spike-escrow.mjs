// Spike ejecutable en Node 22 contra mutinynet.
//
//   npm run spike:escrow -- address
//   npm run spike:escrow -- fund
//   npm run spike:escrow -- complete
//   npm run spike:escrow -- cancel
//
// Variables:
//   SPIKE_SELLER_KEY   hex de 32 bytes; partyA + oráculo (obligatoria)
//   SPIKE_BUYER_KEY    hex de 32 bytes; partyB (obligatoria)
//   SPIKE_SATS         importe del escrow (por defecto 10000)
//   SPIKE_TIMEOUT      timeout Unix en segundos; por defecto ahora + 600
//   SPIKE_TXID         tradeId para el mensaje de liberación (por defecto "spike")
//
// Nunca uses claves reales: mutinynet es una red de pruebas pública.

import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  Arkade,
  DefaultVtxo,
  InMemoryContractRepository,
  InMemoryVirtualTxRepository,
  InMemoryWalletRepository,
  SingleKey,
  Wallet,
  timelockToSequence,
} from '@arkade-os/sdk';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const meta = JSON.parse(
  readFileSync(resolve(root, 'contracts/escrow.meta.json'), 'utf8')
);
const program = JSON.parse(
  readFileSync(resolve(root, 'contracts/escrow.program.json'), 'utf8'),
  (_key, value) =>
    value && typeof value === 'object' && typeof value.$bigint === 'string'
      ? BigInt(value.$bigint)
      : value
);

const OPERATOR_URL = process.env.SPIKE_OPERATOR_URL ?? 'https://mutinynet.arkade.sh';
const EMULATOR_URL =
  process.env.SPIKE_EMULATOR_URL ?? 'https://emulator.mutinynet.arkade.sh';
const SELLER_HEX = process.env.SPIKE_SELLER_KEY;
const BUYER_HEX = process.env.SPIKE_BUYER_KEY;
const SATS = BigInt(process.env.SPIKE_SATS ?? '10000');
const TRADE_ID = process.env.SPIKE_TRADE_ID ?? 'spike';
const TIMEOUT_AT = BigInt(
  process.env.SPIKE_TIMEOUT ?? Math.floor(Date.now() / 1000) + 600
);
const COMMAND = process.argv[2] ?? 'address';

if (!SELLER_HEX || !BUYER_HEX) {
  console.error('Define SPIKE_SELLER_KEY y SPIKE_BUYER_KEY (hex de 32 bytes).');
  process.exit(2);
}

const sellerKey = SingleKey.fromHex(SELLER_HEX);
const buyerKey = SingleKey.fromHex(BUYER_HEX);

const releaseText = `arkade-p2p:release:${TRADE_ID}`;
const releaseMessageHash = sha256(new TextEncoder().encode(releaseText));
const oracleMessageHash = sha256(releaseMessageHash);

const client = await Arkade.connect({
  service: { operatorUrl: OPERATOR_URL, emulatorUrl: EMULATOR_URL },
  identity: sellerKey,
});

const info = await client.arkProvider.getInfo();
const exitDelay = info.unilateralExitDelay;
if (exitDelay === undefined) {
  throw new Error('El operador no reporta unilateralExitDelay.');
}

const sellerVtxo = new DefaultVtxo.Script({
  pubKey: await sellerKey.xOnlyPublicKey(),
  serverPubKey: client.serverKey,
  csvTimelock: { type: 'seconds', value: exitDelay },
});
const buyerVtxo = new DefaultVtxo.Script({
  pubKey: await buyerKey.xOnlyPublicKey(),
  serverPubKey: client.serverKey,
  csvTimelock: { type: 'seconds', value: exitDelay },
});
const sellerAddress = sellerVtxo.address(client.network.hrp, client.serverKey);
const buyerAddress = buyerVtxo.address(client.network.hrp, client.serverKey);

const args = {
  partyAPk: await sellerKey.xOnlyPublicKey(),
  partyBPk: await buyerKey.xOnlyPublicKey(),
  oraclePk: await sellerKey.xOnlyPublicKey(),
  oracleMessageHash,
  'partyAScript.program': sellerVtxo.tweakedPublicKey,
  'partyAScript.version': 1n,
  'partyBScript.program': buyerVtxo.tweakedPublicKey,
  'partyBScript.version': 1n,
  amount: SATS,
  timeoutAt: TIMEOUT_AT,
  exit: BigInt(timelockToSequence({ type: 'seconds', value: exitDelay })),
};

const contract = client.contract(program, args);

const report = {
  command: COMMAND,
  operatorUrl: OPERATOR_URL,
  emulatorUrl: EMULATOR_URL,
  unilateralExitDelay: String(exitDelay),
  escrowAddress: contract.address,
  sellerAddress: sellerAddress.encode(),
  buyerAddress: buyerAddress.encode(),
  sellerPubkey: Buffer.from(args.partyAPk).toString('hex'),
  buyerPubkey: Buffer.from(args.partyBPk).toString('hex'),
  amount: String(SATS),
  timeoutAt: String(TIMEOUT_AT),
  releaseText,
  releaseMessageHash: Buffer.from(releaseMessageHash).toString('hex'),
  oracleMessageHash: Buffer.from(oracleMessageHash).toString('hex'),
  programHash: meta.programHash,
  artifactFingerprint: meta.artifactFingerprint ?? null,
};

const log = value => console.log(JSON.stringify(value, null, 2));

if (COMMAND === 'address') {
  log(report);
  process.exit(0);
}

if (COMMAND === 'fund') {
  const wallet = await Wallet.create({
    identity: sellerKey,
    service: { operatorUrl: OPERATOR_URL, emulatorUrl: EMULATOR_URL },
    storage: {
      walletRepository: new InMemoryWalletRepository(),
      contractRepository: new InMemoryContractRepository(),
      virtualTxRepository: new InMemoryVirtualTxRepository(),
    },
    settlementConfig: false,
  });
  const balance = await wallet.getBalance();
  log({ ...report, walletBalance: String(balance.total) });
  const txid = await wallet.send({
    recipients: [{ address: contract.address, amount: Number(SATS) }],
  });
  log({ ...report, fundingTxid: txid });
  process.exit(0);
}

const [output] = await contract.getUtxos();
if (!output) {
  log({ ...report, error: 'El escrow no tiene salida; ejecuta fund primero.' });
  process.exit(3);
}

if (COMMAND === 'complete') {
  const signature = await sellerKey.signMessage(releaseMessageHash, 'schnorr');
  const result = await contract.functions
    .complete({ arkadeScript: [releaseMessageHash, signature] })
    .from(output)
    .to(buyerAddress.pkScript, SATS)
    .send();
  log({
    ...report,
    inputValue: String(output.value),
    releaseTxid: result.txid,
  });
  process.exit(0);
}

if (COMMAND === 'cancel') {
  const result = await contract.functions
    .cancel()
    .from(output)
    .to(sellerAddress.pkScript, BigInt(output.value))
    .send();
  log({
    ...report,
    inputValue: String(output.value),
    cancelTxid: result.txid,
  });
  process.exit(0);
}

console.error(`Comando desconocido: ${COMMAND}`);
process.exit(2);
