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
6. runs `./gradlew assembleRelease` for `arm64-v8a` only;
7. signs the release APK with the Android debug keystore (sideload/testing
   only, not for Play Store distribution);
8. verifies the APK signature and ABI;
9. uploads the APK as the `arkade-p2p-lite-release` artifact.

No local dependency download is required.

## 4. Install the APK

Download the artifact from the workflow run, unzip it, and install the APK:

```bash
adb install -r app-release.apk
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
   - screen lock (optional; off by default for testing).
   When enabled, the app locks after 10 minutes in the background.

The operator (`https://mutinynet.arkade.sh`), indexer
(`https://mutinynet.arkade.sh`), emulator
(`https://emulator.mutinynet.arkade.sh`), esplora
(`https://mempool.mutinynet.arkade.sh/api`), and network (`mutinynet`) are
pinned in the build and shown read-only. Default relays are
`wss://relay.damus.io`, `wss://nos.lol`, and `wss://relay.primal.net`; the
reference rate comes from `https://api.yadio.io/exrates/BTC` and is cached for
one hour; the default escrow timeout is 1800 seconds and the default order
expiry is 60 minutes. Mainnet is disabled in code. The app shows a testnet banner; if it is
missing, stop and fix the build.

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
  startup reconciliation of non-terminal trades, and the OPERACIONES screen
  rebuilt from SQLite.
- Bottom navigation (LIBRO / OPERACIONES / CHAT), a left-side menu, an optional
  screen lock, copy buttons, external funding, and role-specific actions.
- v0.2: a BTC/fiat reference rate from Yadio with a one-hour local cache,
  manual refresh, stale fallback, and a "CALCULAR SATS DESDE FIAT" helper. It
  is informational only; orders stay fixed-price.
- v0.3: optional 1–5 reputation between the parties of a terminal trade,
  published as signed Nostr events with an evidence txid. The trade screen
  shows the average, count, and distinct counterparties, with a warning that it
  is not an escrow guarantee.

### Validation record

- **2026-12-05**: two-device release flow validated by the user with the 0.1.6
  APK (`versionCode` 7, commit `ebddbea`): publish, take, derive escrow, fund
  from an external wallet, mark fiat sent, and release. `complete` was accepted
  by the operator. This closes T043.
- **2026-12-05**: killing and reopening the app preserved the active trade, its
  escrow address, and the funded state. This closes T053. Use COMPROBAR FONDEO
  if the index poll has not caught up yet.
- **2026-12-05**: live operator query confirmed `unilateralExitDelay = 2048`,
  program hash `9cdf7fa6...ae343`, server/emulator keys, dust 330 sats, and the
  intent fee formula. It matched the committed constants, so no endpoint change
  was needed. Together with the two-device txids, this closes T022 and T023.
  Arkade txids: funding `4605731b…956953a4`, release `118c3400…fd11905f`,
  cancel `dd9a0e43…e1eba673` (virtual transactions; Esplora returns 404).
- **2026-12-05**: the cancel-after-timeout run (T048) was executed with a
  180-second escrow timeout. Both devices showed `refunded`. The seller cancelled after `timeoutAt`, both
  devices showed `refunded`, and the cancel txid is
  `dd9a0e43cccb70122ee6479ed638c36b13a6404db4c90c6b3c643b66e1eba673`.
  A 120-second timeout was tried first but left no margin to fund and confirm
  the deposit before expiry, so the minimum practical timeout is 180 seconds.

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

After the run, open the finished trade from **OPERACIONES -> COMPLETADAS**. The
**Comprobantes** card shows the funding and release txids with COPIAR buttons;
paste them into the T022 record in `research.md`.

## 7. Cancel smoke test (T048)

1. In Configuración, set the escrow timeout to `180` seconds. The app now
   rejects anything shorter: 120 seconds does not leave enough time to fund the
   escrow and confirm the deposit before `timeoutAt`.
2. Device A publishes a sell order and Device B takes it.
3. Device A funds the escrow from the external wallet and both devices show
   `funded`.
4. Do not mark fiat sent and do not release. The buyer keeps the app open so the
   trade stays live.
5. Wait until `timeoutAt` is reached; the countdown uses a 60-second
   conservative margin, so the cancel button enables slightly after the
   absolute timeout.
6. Device A (sats seller) presses CANCELAR and confirms.
7. Device A receives the whole escrow input and both devices show `refunded`.
8. Copy the cancel txid from the trade screen and paste it below.

Before `timeoutAt`, the cancel action must be disabled. After `timeoutAt`, both
release and cancel are valid; the first valid spend wins.

**T048 result**: passed on 2026-12-05 with a 180-second timeout. The seller
recovered the escrow and both devices showed `refunded`. Cancel txid:
`dd9a0e43cccb70122ee6479ed638c36b13a6404db4c90c6b3c643b66e1eba673`.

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
| App cannot reach the operator | Operator/indexer/emulator URLs are read-only in Configuración; check mutinynet status and rebuild if they are wrong. |
| Escrow addresses differ | Do not fund; compare the canonical parameters and program hash. |
| Funding not detected | Wait for the output; verify the amount and address. |
| Cancel disabled | `timeoutAt` has not been reached; check the countdown. |
| Reference rate unavailable | Check connectivity or press ACTUALIZAR TASA in the order form; publishing still works at a fixed price. |
| Reputation does not appear | The rating is fetched from relays; check connectivity and that the trade is terminal with a txid. |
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
