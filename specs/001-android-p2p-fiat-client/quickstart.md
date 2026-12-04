# Quickstart: Android P2P Fiat Client

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md)

This quickstart assumes no local Android, Node, Java, or Gradle installation.
The APK is built and published by GitHub Actions.

## 1. Push the project to GitHub

The workflows live at:

- `.github/workflows/escrow.yml` — compiles `contracts/escrow.ark`, verifies
  the committed `contracts/escrow.program.json` and `contracts/escrow.meta.json`,
  and runs the mutinynet spike when requested.
- `.github/workflows/android.yml` — builds the APK from `arkade-p2p-lite/` and
  uploads the artifact.

Push the repository to GitHub and enable Actions.

## 2. Verify the escrow program

Open **Actions -> Escrow artifact -> Run workflow**. The workflow:

1. checks out the repository;
2. installs Node 22;
3. runs `npm ci` in `arkade-p2p-lite/`;
4. runs `npm run compile:escrow -- --check`;
5. byte-compares the compiled program and metadata with the committed files;
6. optionally runs `npm run spike:escrow` against mutinynet.

Do not build the APK until this workflow passes. A contract change changes the
escrow address and must be treated as a new escrow version.

## 3. Run the Android workflow

Open **Actions -> Android APK -> Run workflow**, or push to `main`. The workflow:

1. checks out the repository;
2. installs Node 22 and Java 17;
3. installs the Android SDK;
4. runs `npm ci`;
5. runs `npx expo prebuild --platform android --clean --no-install`;
6. runs `./gradlew assembleDebug`;
7. uploads the APK as the `arkade-p2p-lite-debug` artifact.

No local dependency download is required.

## 4. Install the APK

Download the artifact from the workflow run, unzip it, and install the APK:

```bash
adb install -r arkade-p2p-lite-debug.apk
```

Or copy the APK to the device and open it with the file manager. Allow installs
from unknown sources for the file manager if prompted.

## 5. Configure the app

On first launch:

1. Create a new wallet or import a mnemonic.
2. Set a passphrase and confirm the encrypted backup. Nothing can be published
   until the backup is confirmed.
3. Open **Settings** and adjust:
   - relays (one per line);
   - default currency (`CUP`, `USD`, or `EUR`);
   - escrow timeout in seconds (default 1800);
   - order expiry in minutes (default 60);
   - automatic lock in seconds (default 60).

The operator (`https://mutinynet.arkade.sh`), emulator
(`https://emulator.mutinynet.arkade.sh`), and network (`mutinynet`) are pinned
in the build and shown read-only. Mainnet is disabled in code. The app shows a
testnet banner; if it is missing, stop and fix the build.

### Implemented in this build

- Wallet creation, import, encrypted vault, biometric unlock, and an optional
  screen lock (off by default for testing, 10-minute auto-lock when enabled).
- Versioned SQLite schema and repositories.
- Order publication (NIP-69), relay subscription, validation, and the local
  order book, with LIBRO / OPERACIONES / CHAT tabs and a side menu for Cuenta,
  Configuración, and Acerca de.
- Escrow agreement canonicalization, compiled program loading, derivation of
  payout scripts, and address/hash comparison guards.
- NIP-17 DM transport for trade messages (`take`, `terms`, `funded`,
  `fiat_sent`, `released`).
- Take flow with terms exchange and order `in-progress` publication.
- External funding by the seller with exact-amount verification against the
  operator index; either party can confirm it.
- Buyer fiat-paid notice and seller release through the `complete` path.
- Timeout countdown with a conservative operator-clock margin, seller cancel
  after the timeout, and `refunded` notice. The clock stops on terminal states.
- Private trade chat in its own CHAT inbox and conversation screen (never
  inside Operaciones), copy buttons for the escrow, seller, and buyer addresses,
  order withdrawal, and pre-funding cancellation.
- The maker's trade screen refreshes from SQLite before a trade row exists, and
  the taker re-sends the request while waiting, so a lost DM self-heals.
- Idempotent application of trade messages, a persistent outbox with backoff,
  startup reconciliation of non-terminal trades, and a "Tus comercios" section
  rebuilt from SQLite.

The mutinynet two-device release and cancel runs (T043/T048) and the physical
restart test (T053) still have to be executed before relying on the flow with
meaningful amounts; the local test suite does not prove the operator accepts
`complete`/`cancel` for this covenant.

## 6. Two-device smoke test

1. Device A publishes a sell order: 10,000 sats, 100 CUP, payment method
   "transferencia", 60-minute expiry.
2. Device B sees the order and takes it.
3. Both devices show the same escrow address, parameters hash, and program
   hash.
4. Device A (sats seller) funds the escrow.
5. Both devices show the trade as funded.
6. Device B pays fiat outside the app and marks "fiat sent".
7. Device A verifies the payment and releases.
8. Device B receives the sats.

If the addresses differ, do not fund. Compare the canonical parameters and the
program hash.

## 7. Cancel smoke test

1. Create and fund a second trade.
2. Do not release.
3. Wait until `timeoutAt` is reached.
4. Device A (sats seller) executes the cancel.
5. Device A receives the sats.

Before `timeoutAt`, the cancel action must be disabled. After `timeoutAt`, both
release and cancel are valid; the first valid spend wins.

## 8. Restart test

1. Start a trade and fund it.
2. Kill the app from the Android task manager.
3. Reopen the app and unlock it.
4. Confirm the trade still shows the same escrow address and `funded` state.
5. Confirm no duplicate messages appear.

## Troubleshooting

| Symptom | Check |
|---|---|
| No APK artifact | Workflow failed; inspect the Gradle or `expo prebuild` step. |
| Escrow program hash mismatch | Run `npm run compile:escrow` and commit both generated files; do not hand-edit them. |
| App cannot reach relays | Settings -> relays; device connectivity. |
| App cannot reach the operator | Settings -> operator/emulator URLs; mutinynet status. |
| Escrow addresses differ | Do not fund; compare the canonical parameters and program hash. |
| Funding not detected | Wait for the output; verify the amount and address. |
| Cancel disabled | `timeoutAt` has not been reached; check the countdown. |
| Release fails | Check the seller's attestation, the emulator URL, and the contract output. |
| Mainnet warning | The build is misconfigured; do not proceed. |

## Security Notes

- This is an educational testnet build. Do not use real funds.
- Back up the wallet before publishing or funding.
- Do not share the mnemonic or private keys with anyone.
- The app never asks for the mnemonic over a network.
- Fiat payment is outside the app and is not verified automatically.
- There is no arbiter in v1. The buyer relies on the seller releasing before
  the timeout. Read the warning before paying fiat.
