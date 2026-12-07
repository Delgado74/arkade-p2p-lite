// SPIKE ejecutable en Node 22 contra mutinynet para la ruta de árbitro.
//
//   npm run spike:arbiter -- address
//   npm run spike:arbiter -- balance
//   npm run spike:arbiter -- status
//   npm run spike:arbiter -- fund
//   SPIKE_FROM=buyer npm run spike:arbiter -- send   # recicla sats
//   npm run spike:arbiter -- complete
//   SPIKE_ARBITER=ana npm run spike:arbiter -- resolve
//   npm run spike:arbiter -- cancel
//
// Variables:
//   SPIKE_SELLER_KEY     hex de 32 bytes; partyA + oráculo de complete
//   SPIKE_BUYER_KEY      hex de 32 bytes; partyB (recibe en complete/resolve)
//   SPIKE_ANA_KEY        hex de 32 bytes; árbitro ANA
//   SPIKE_BRAULIO_KEY    hex de 32 bytes; árbitro BRAULIO
//   SPIKE_CARMEN_KEY     hex de 32 bytes; árbitro CARMEN
//   SPIKE_ARBITER        ana | braulio | carmen (por defecto ana), solo resolve
//   SPIKE_SATS           importe del escrow (por defecto 10000)
//   SPIKE_TIMEOUT        timeout Unix en segundos; por defecto ahora + 600
//   SPIKE_TRADE_ID       tradeId del mensaje de resolución (por defecto "spike")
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
  readFileSync(resolve(root, 'contracts/spike/arbiter_escrow.meta.json'), 'utf8')
);
const program = JSON.parse(
  readFileSync(resolve(root, 'contracts/spike/arbiter_escrow.program.json'), 'utf8'),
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
const ANA_HEX = process.env.SPIKE_ANA_KEY;
const BRAULIO_HEX = process.env.SPIKE_BRAULIO_KEY;
const CARMEN_HEX = process.env.SPIKE_CARMEN_KEY;
const SATS = BigInt(process.env.SPIKE_SATS ?? '10000');
const TRADE_ID = process.env.SPIKE_TRADE_ID ?? 'spike';
const TIMEOUT_AT = BigInt(
  process.env.SPIKE_TIMEOUT ?? Math.floor(Date.now() / 1000) + 600
);
const COMMAND = process.argv[2] ?? 'address';
const ARBITER = (process.env.SPIKE_ARBITER ?? 'ana').toLowerCase();

if (
  !SELLER_HEX ||
  !BUYER_HEX ||
  !ANA_HEX ||
  !BRAULIO_HEX ||
  !CARMEN_HEX
) {
  console.error(
    'Define SPIKE_SELLER_KEY, SPIKE_BUYER_KEY, SPIKE_ANA_KEY, SPIKE_BRAULIO_KEY y SPIKE_CARMEN_KEY.'
  );
  process.exit(2);
}

const sellerKey = SingleKey.fromHex(SELLER_HEX);
const buyerKey = SingleKey.fromHex(BUYER_HEX);
const anaKey = SingleKey.fromHex(ANA_HEX);
const braulioKey = SingleKey.fromHex(BRAULIO_HEX);
const carmenKey = SingleKey.fromHex(CARMEN_HEX);

const arbiterKeys = { ana: anaKey, braulio: braulioKey, carmen: carmenKey };
const arbiterNames = {
  ana: 'resolveAna',
  braulio: 'resolveBraulio',
  carmen: 'resolveCarmen',
};

if (COMMAND === 'resolve' && !arbiterKeys[ARBITER]) {
  console.error(`SPIKE_ARBITER inválido: ${ARBITER} (usa ana, braulio o carmen).`);
  process.exit(2);
}

const releaseText = `arkade-p2p:release:${TRADE_ID}`;
const releaseMessageHash = sha256(new TextEncoder().encode(releaseText));
const oracleMessageHash = sha256(releaseMessageHash);

const resolveText = `arkade-p2p:resolve:${TRADE_ID}`;
const resolveMessageHash = sha256(new TextEncoder().encode(resolveText));
// El constructor recibe sha256(resolveMessageHash); la firma es sobre
// resolveMessageHash, igual que el patrón de release del escrow actual.
const resolveOracleHash = sha256(resolveMessageHash);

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
  arbiterAnaPk: await anaKey.xOnlyPublicKey(),
  arbiterBraulioPk: await braulioKey.xOnlyPublicKey(),
  arbiterCarmenPk: await carmenKey.xOnlyPublicKey(),
  oracleMessageHash,
  resolveMessageHash: resolveOracleHash,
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
  arbiters: {
    ana: Buffer.from(args.arbiterAnaPk).toString('hex'),
    braulio: Buffer.from(args.arbiterBraulioPk).toString('hex'),
    carmen: Buffer.from(args.arbiterCarmenPk).toString('hex'),
  },
  amount: String(SATS),
  timeoutAt: String(TIMEOUT_AT),
  releaseText,
  releaseMessageHash: Buffer.from(releaseMessageHash).toString('hex'),
  oracleMessageHash: Buffer.from(oracleMessageHash).toString('hex'),
  resolveText,
  resolveMessageHash: Buffer.from(resolveMessageHash).toString('hex'),
  resolveOracleHash: Buffer.from(resolveOracleHash).toString('hex'),
  programHash: meta.programHash,
  artifactFingerprint: meta.artifactFingerprint ?? null,
};

const log = value => console.log(JSON.stringify(value, null, 2));

const openWallet = async identity => {
  const wallet = await Wallet.create({
    identity,
    service: { operatorUrl: OPERATOR_URL, emulatorUrl: EMULATOR_URL },
    storage: {
      walletRepository: new InMemoryWalletRepository(),
      contractRepository: new InMemoryContractRepository(),
      virtualTxRepository: new InMemoryVirtualTxRepository(),
    },
    settlementConfig: false,
  });
  return wallet;
};

const openSellerWallet = () => openWallet(sellerKey);

if (COMMAND === 'address') {
  log(report);
  process.exit(0);
}

if (COMMAND === 'status') {
  const [sellerWallet, buyerWallet] = await Promise.all([
    openSellerWallet(),
    openWallet(buyerKey),
  ]);
  const [sellerBalance, buyerBalance, escrowUtxos] = await Promise.all([
    sellerWallet.getBalance(),
    buyerWallet.getBalance(),
    contract.getUtxos(),
  ]);
  log({
    ...report,
    escrowUtxos: escrowUtxos.map(utxo => ({
      value: String(utxo.value),
      txid: utxo.txid ?? null,
      vout: utxo.vout ?? null,
    })),
    sellerWalletBalance: String(sellerBalance.total),
    buyerWalletBalance: String(buyerBalance.total),
  });
  process.exit(0);
}

if (COMMAND === 'balance') {
  const wallet = await openSellerWallet();
  const balance = await wallet.getBalance();
  log({ ...report, walletBalance: String(balance.total) });
  process.exit(0);
}

if (COMMAND === 'send') {
  // Recicla sats entre las billeteras del spike (por defecto comprador -> vendedor)
  // para poder financiar otro escrow sin salir del script.
  const from = (process.env.SPIKE_FROM ?? 'buyer').toLowerCase();
  if (from !== 'buyer' && from !== 'seller') {
    console.error('SPIKE_FROM inválido: usa buyer o seller.');
    process.exit(2);
  }
  const sourceKey = from === 'buyer' ? buyerKey : sellerKey;
  const destination = from === 'buyer' ? sellerAddress : buyerAddress;
  const wallet = await openWallet(sourceKey);
  const balance = await wallet.getBalance();
  if (balance.total < Number(SATS)) {
    log({
      ...report,
      from,
      walletBalance: String(balance.total),
      error: `Fondos insuficientes en la billetera ${from}: ${balance.total} < ${SATS}.`,
    });
    process.exit(4);
  }
  const txid = await wallet.send({
    recipients: [{ address: destination.encode(), amount: Number(SATS) }],
  });
  log({
    ...report,
    from,
    to: destination.encode(),
    walletBalance: String(balance.total),
    sendTxid: txid,
  });
  process.exit(0);
}

if (COMMAND === 'fund') {
  const wallet = await openSellerWallet();
  const balance = await wallet.getBalance();
  if (balance.total < Number(SATS)) {
    log({
      ...report,
      walletBalance: String(balance.total),
      error: `Fondos insuficientes en la billetera del vendedor: ${balance.total} < ${SATS}. Envía sats Arkade a sellerAddress (o usa el faucet + boarding) y reintenta.`,
    });
    process.exit(4);
  }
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

if (COMMAND === 'resolve') {
  const arbiterKey = arbiterKeys[ARBITER];
  const functionName = arbiterNames[ARBITER];
  const signature = await arbiterKey.signMessage(resolveMessageHash, 'schnorr');
  const result = await contract.functions[functionName]({
    arkadeScript: [resolveMessageHash, signature],
  })
    .from(output)
    .to(buyerAddress.pkScript, SATS)
    .send();
  log({
    ...report,
    arbiter: ARBITER,
    inputValue: String(output.value),
    resolveTxid: result.txid,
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
