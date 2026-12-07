# Research: Android P2P Fiat Client with Arkade Escrow

**Date**: 2026-11-30
**Feature**: [spec.md](./spec.md) | [plan.md](./plan.md)

This document records the technical decisions for the client-only teaching
prototype. Items marked **Provisional** must be validated by the spike before
implementation.

## D1. Application stack

**Decision**: Expo 58 + React Native 0.88.1 + React 19.3.1 + TypeScript,
packaged as an Android APK with `expo prebuild` and Gradle.

**Rationale**: This is the stack already proven by the reference project
`~/canoark`, which is a real, installable Android APK using
`@arkade-os/sdk` 0.5.13. There is no DOM and no WebView, so classic XSS does
not apply. This feature pins `0.5.15` instead: during the Phase 1 spike,
`0.5.13` rejected the artifacts emitted by `@arkade-os/compiler` 0.1.1
(`OPERATOR_KEY` versus `EMULATOR_KEY`). `0.5.15` accepts them, and the app
consumes the compiled `Program` JSON directly (see D13). It gives native access to Android Keystore and SQLite through Expo
modules, and it avoids the WebView concerns that ruled out Capacitor.

**Alternatives considered**:
- Capacitor: rejected because it embeds a WebView and a DOM, which the user
  explicitly wanted to avoid for credential security.
- Kotlin + Jetpack Compose: the most native option, but it needs a native
  implementation of Arkade signing and the covenant flow. Too large for v1.
- Bare React Native without Expo: possible, but Expo's secure store, SQLite,
  crypto, and prebuild already match the proven reference.

**Residual risk**: The mnemonic is decrypted into the JavaScript runtime while
the app is unlocked. This is what the reference project does. It removes XSS
but not a compromised JS runtime. Mitigations: encrypted vault, passphrase,
optional biometrics, auto-lock, no remote code, no dynamic updates, no secret
logs, pinned dependencies.

## D2. Arkade SDK boundary

**Decision**: Wrap the SDK behind a small `ArkadeSession` and `EscrowProvider`
in `src/lib/arkade/` and `src/lib/escrow/`. The UI never imports SDK types
directly.

**Rationale**: Arkade is still maturing. A narrow boundary isolates SDK changes,
makes the provider fakeable in tests, and keeps the trade state machine
independent of the SDK version.

**Pinned versions**:
- `@arkade-os/sdk` 0.5.15 (0.5.13 is incompatible with compiler 0.1.1 output)
- `@arkade-os/compiler` 0.1.1 (build-time only)
- `nostr-tools` 2.24.1 exact (the version pinned by the reference project)

**Validated in Phase 1**: `Arkade.connect` with `{ operatorUrl, emulatorUrl }`
reaches mutinynet, reports `unilateralExitDelay = 2048` seconds, and
`client.contract(program, args)` derives a stable `tark1…` address from the
compiled program. **Provisional**: Confirm that `Arkade.connect` can use the
Expo SQLite contract repository on-device.

## D3. Escrow model

**Decision**: Use the official `Escrow` contract from the Arkade documentation
([`/vaults/reference/escrow`](https://docs.arkadeos.com/vaults/reference/escrow)),
copied byte-for-byte, adapted only by binding our roles:

- `partyA` = sats seller, funds the escrow, receives on cancel and surplus.
- `partyB` = fiat buyer, receives `amount` on release.
- `oraclePk` = sats seller, signs the trade-specific release attestation.
- `timeoutAt` = absolute Unix timestamp, enforced by the operator's enclave
  clock.
- `unilateral` = buyer and seller, after the operator's exit delay.

There is no independent arbiter in v1.

**Rationale**: The contract pins the payout scripts, so the funder cannot send
the escrow to a third party. It also removes the need for the buyer to sign a
partial transaction: the seller releases when fiat arrives, even if the buyer
is offline. This is simpler and safer than the raw 3-of-3 multisig that was
originally proposed.

**Verified contract semantics** (from the official documentation):

- `complete(oracleMsg, oracleSig)` requires a single input, checks
  `sha256(oracleMsg) == oracleMessageHash`, and verifies the seller's BIP340
  signature over `oracleMsg` with `checkSigFromStack`. Output 0 pays
  `partyBScript` at least `amount`; a surplus above 330 sats must go to
  `partyAScript` on output 1.
- `cancel()` requires a single input, `checkTime(timeoutAt)` on the operator's
  enclave clock, and pays the whole input value to `partyAScript`.
- `unilateral(partyASig, partyBSig)` requires `older(exit)` and both signatures.
- `oracleMsg` is `bytes32`, so the signed message is the 32-byte SHA-256 of the
  release text, and `oracleMessageHash` is the SHA-256 of that digest (a double
  hash of the text).
- Anyone can submit `complete` or `cancel`; the address pins the destination
  and the signatures decide the moment.

**Terminology note**: the Arkade documentation calls `partyA` the "buyer"
because it funds the escrow and receives a refund. Our mapping is by fund flow:
the sats seller is `partyA` and the fiat buyer is `partyB`. This inversion MUST
be stated in the UI and in the agreement.

**Alternatives considered**:
- Raw `VtxoScript` with `MultisigTapscript` 3-of-3 release and
  `CLTVMultisigTapscript` 2-of-2 refund: still supported, but requires partial
  signature exchange over Nostr and does not pin destinations in the script.
- Independent arbiter leaf: explicitly out of scope for v1. The contract can be
  extended later as a new escrow version.

**Trust model**: Without an arbiter, the fiat buyer relies on the sats seller
releasing before the timeout. The seller can cancel after the timeout. This is
inherent to the no-arbiter constraint and MUST be shown in the UI.

## D4. Timeout value

**Decision**: `timeoutAt` is an absolute Unix timestamp, defaulting to **30
minutes** after the trade terms are agreed, configurable between 10 and 120
minutes in the educational build.

**Rationale**: The covenant's `cancel` uses `checkTime(timeoutAt)` against the
operator's enclave clock. A wall-clock timeout is simpler than block heights and
works with the documented contract. Thirty minutes is long enough to pay fiat
and release, and short enough for a classroom demo.

**Alternatives considered**:
- Block heights: the raw CLTV script supports them, but the covenant's
  `cancel` is time-based and the operator's clock is the reference.
- 48 hours: realistic for production, too slow for a demo.

**Provisional**: If the emulator enforces a minimum or maximum, use the
operator's accepted range and document it.

## D5. Order expiry and minimum amount

**Decision**: Default order expiry of **60 minutes**, configurable. Minimum
trade amount of **500 sats**.

**Rationale**: A short expiry teaches stale-order handling and keeps the book
clean. The 500-sat floor avoids dust-sized outputs and keeps the escrow
economically meaningful for a demo.

## D6. Currencies and payment method

**Decision**: Currency is a closed enum: `CUP`, `USD`, `EUR`. Payment method is
free text with a maximum of 80 characters, trimmed, stripped of control
characters, and displayed as plain text.

**Rationale**: The maker communicates a preference, not an integration with a
payment processor. A bounded string avoids injection and layout problems.

## D7. Nostr protocol and library

**Decision**: Use `nostr-tools` 2.24.1 for relay pooling, NIP-69 orders, and
NIP-17 gift-wrapped DMs. Do not use NDK.

**Rationale**: `nostr-tools` is already pinned by the reference project and is a
peer of `@arkade-os/swap`. It exposes `nip17.wrapEvent` / `unwrapEvent`, which
produce and consume kind `1059` gift wraps with an inner kind `14` DM. NDK is
not proven in this Expo/Hermes stack.

**Order event**: NIP-69 kind `38383`, addressable. Standard tags:

| Tag | Value |
|---|---|
| `d` | Local order id |
| `k` | `sell` or `buy` |
| `f` | `CUP`, `USD`, or `EUR` |
| `s` | `pending` |
| `amt` | Integer sats >= 500 |
| `fa` | Positive decimal fiat amount |
| `pm` | Free-text payment method, <= 80 chars |
| `expires_at` | Unix seconds |
| `expiration` | Unix seconds for relay deletion |
| `network` | `mutinynet` |
| `layer` | `arkade` (extension; other clients ignore it) |
| `y` | `arkade-p2p` |
| `z` | `order` |

**DM envelope**: NIP-17 inner kind `14`, content is a versioned JSON object:
`{v, type, tradeId, orderId, from, body}`.

**Provisional**: Confirm the exact NIP-69 behavior of the chosen relays and the
NIP-17 self-copy behavior in `nostr-tools` 2.24.1.

## D8. Local persistence

**Decision**: `expo-sqlite` with:
- the SDK `SQLiteContractRepository` for the escrow contract and its outputs;
- an app database for orders, trades, escrow agreements, messages, settings,
  outbox, and cursors.

Use one executor per database file for the whole process, as the reference
project does. Add versioned migrations.

**Rationale**: The app must survive process death and reconcile on restart. The
SDK already persists contracts and virtual outputs; the app adds the market and
trade state. WebView storage is not involved.

**Alternatives considered**:
- AsyncStorage/JSON files: too fragile for trade state and migrations.
- A remote database: violates the client-only constraint.

## D9. Secret storage and backup

**Decision**: Derive a mnemonic-backed identity, encrypt it with a user
passphrase (PBKDF2-HMAC-SHA256, 210,000 iterations, 16-byte salt,
XChaCha20-Poly1305), and store the encrypted blob in `expo-secure-store` with
`WHEN_UNLOCKED_THIS_DEVICE_ONLY`. The screen lock is optional and off by
default for mutinynet testing; when disabled, a copy of the mnemonic stays in
the OS secure store for quick unlock. When enabled, the app asks for the
passphrase on launch and after 10 minutes in the background. Biometrics are an
optional convenience. Clear the decrypted mnemonic from memory on lock. Require
an encrypted backup confirmation before publishing or funding.

**Rationale**: This is the reference project's proven vault design. It keeps the
mnemonic out of SQLite and out of logs, and it survives device restarts. The
device remains the trust boundary.

**Validated on a physical device**: wallet creation, passphrase setup, quick
unlock with the lock disabled, and the encrypted vault work on the test device
(2026-12-05). **Pending**: explicit API 26 and Android 10 biometric checks.

## D10. Build and release

**Decision**: A GitHub Actions workflow builds the APK. It uses
`actions/setup-node` (Node 22), `actions/setup-java` (Temurin 17),
`android-actions/setup-android`, `npm ci`, `npx expo prebuild --platform android
--clean --no-install`, and `./gradlew assembleRelease` for `arm64-v8a` only.
The release APK is signed with the Android debug keystore for sideload testing
(not Play Store distribution), and `apksigner` verifies the signature and ABI.
The APK is uploaded with `actions/upload-artifact` as
`arkade-p2p-lite-release`.

**Rationale**: The user requires all builds in GitHub and no local dependency
installation. `npm ci` enforces the lockfile. The workflow mirrors the proven
`~/canoark` build.

**Validated in CI**: the runner builds, signs, and verifies the `arm64-v8a`
release APK without a local Android SDK (runs `46851143001` and `46855724898`,
build 0.1.1).

## D11. Test strategy

**Decision**:
- Jest 30 + `jest-expo` 58 + `sql.js` for unit and integration tests of order
  parsing, currency and amount validation, agreement canonicalization and hash,
  address comparison, state transitions, replay/idempotency, and message
  envelopes.
- A Node 22 spike (`scripts/spike-escrow.mjs`) compiles `escrow.ark`, connects
  to mutinynet, creates the contract, funds it, releases it, and cancels a
  second escrow after a short timeout.
- Manual two-device E2E on mutinynet for the full trade and restart recovery.

**Rationale**: The riskiest parts are deterministic and testable without an
Android emulator. The covenant and operator integration need a real network and
are covered by the spike and the manual runbook.

## D12. Network and endpoints

**Decision**: Mutinynet only. Endpoints are configuration values with no
hardcoded mainnet defaults:

| Setting | Value |
|---|---|
| operator / indexer | `https://mutinynet.arkade.sh` |
| emulator | `https://emulator.mutinynet.arkade.sh` |
| Esplora | `https://mempool.mutinynet.arkade.sh/api` |
| Arkade explorer | `https://explorer.mutinynet.arkade.sh` |
| address HRP | `tark` |

The app shows a prominent testnet banner. Mainnet is disabled by a build-time
flag and a runtime guard. The agreement pins the operator URL, emulator URL,
exit delay, and operator keys so both peers derive the same contract address.

**Rationale**: This prevents accidental real-funds use and keeps the teaching
app portable across operators.

**Validated against the live mutinynet operator (2026-12-05)**:

| Field | Value |
|---|---|
| operator / indexer | `https://mutinynet.arkade.sh` |
| emulator | `https://emulator.mutinynet.arkade.sh` |
| Esplora | `https://mempool.mutinynet.arkade.sh/api` |
| network / HRP | `mutinynet` / `tark` |
| server key | `301078808e4f7bc0dadfe29e34b1df8eaf0108ef06b1722274075ebc107a127a` |
| emulator key | `03f823b9b2febc81f4af967e77aed2f541cbd3397c6d8f5a72e32eb7b471af889a` |
| unilateral exit delay | `2048` seconds |
| dust | `330` sats |
| tx fee rate | `0` |
| intent fee | `offchainInput`: 0.2% when `expiry - now() > 518656`, otherwise 0 |
| program hash | `9cdf7fa6f111591e3b50db15a3d7adf64966db444cf52b7baabc490f788ae343` |

End-to-end runs on the same date produced these Arkade txids (offchain
virtual transactions, so the Esplora endpoint returns 404 by design):

- funding: `4605731b485fbafed5cf8d98003d6b6fbe0263704154127f97b0bc90956953a4`
- release: `118c34004dec5872925aad6bf82bfa19eb3f0fa7a5178cb1fa97fceafd11905f`
- cancel: `dd9a0e43cccb70122ee6479ed638c36b13a6404db4c90c6b3c643b66e1eba673`

The emulator accepts absolute timeouts shorter than 180 seconds, but 120
seconds left no margin to fund and confirm the deposit. The app therefore
enforces a 180-second minimum.

## D13. Contract compilation

**Decision**: Keep `contracts/escrow.ark` as the source of truth, copied
verbatim from the official documentation. Compile it in Node 22 with `compile`
from `@arkade-os/sdk/compiler` (which loads the optional peer
`@arkade-os/compiler` 0.1.1). Commit two generated files:
`contracts/escrow.program.json` (the compiled `Program`, with `bigint` values
tagged as `{"$bigint":"…"}`) and `contracts/escrow.meta.json` (contract name,
compiler `artifact.fingerprint`, source `sha256`, and `programHash`). CI
recompiles and byte-compares both files. The app imports the program, revives
the tagged `bigint`s, and passes it directly to `client.contract(program,
args)`; the compiler never runs on the device.

**Rationale**: The compiler is WebAssembly and is not proven in Hermes. Moving
it to build time removes that risk and makes the output auditable. `compile`
returns `{ program, artifact, diagnostics }`, and `program` is exactly what
`client.contract` expects. The SDK root does **not** export
`programFromArtifact` or `stringifyArtifact` at runtime in 0.5.13 or 0.5.15,
so committing the `Program` avoids depending on private subpaths.
`programHash` is part of the escrow agreement, so both peers use the same
contract.

**Validated in Phase 1**: The compiler emits the expected three functions
(`complete`, `cancel`, `unilateral`), the artifact fingerprint is stable, and
the serialized program round-trips through JSON to the same escrow address.
`escrow.program.json` is therefore the runtime artifact.

**Residual risk**: The compiler emits two `unsigned-spend-path` warnings for
`complete` and `cancel` because those leaves are gated by the emulator's
injected `operatorSig`, not by a user signature. That is the documented escrow
design; the emulator enforces the covenant and the clock.

## D14. Lock and session lifecycle

**Decision**: The screen lock is optional and off by default. When enabled, the
app asks for the passphrase on launch and locks after 10 minutes in the
background (fixed; the UI does not expose the interval). On lock, close the
Arkade session, clear the decrypted mnemonic and signing keys from memory, and
keep the encrypted vault. On unlock, rebuild the session and reconcile state.
A manual lock always removes the quick-unlock copy.

**Rationale**: The reference project uses this pattern. It limits the window in
which a compromised JS runtime can access keys.

## D15. Reference exchange rates without a daemon (v0.2)

**Decision**: Fetch BTC/fiat reference rates from Yadio over HTTPS
(`https://api.yadio.io/exrates/BTC`), validate the `{ BTC: { CUR: number } }`
shape, cache the whole map in the `settings` table under `rates.cache.v1`, and
consider it fresh for one hour. Offer a manual refresh and a
"calculate sats from fiat" helper in the new-order form. If the network fails,
use the stale cache with a visible marker; if there is no cache, show the rate
as unavailable and keep the form usable.

**Rationale**: Mostro's client reads a NIP-33 `kind 30078` event with d-tag
`mostro-rates` signed by its daemon, falls back to Yadio, and then to a local
cache. This project is client-only: there is no daemon, no Mostro pubkey, and
no trusted signer for a rate event. Accepting an arbitrary Nostr rate event
would be an unauthenticated price oracle. Yadio is therefore the only source,
with the same one-hour freshness rule. The rate is informational: orders stay
fixed-price and the rate never enters the agreement or the escrow.

**Out of scope**: market-rate orders (`amount: 0` plus `premium`), premium
validation, and pricing at trade time. Those require a daemon that fixes the
price when the trade starts, which contradicts the client-only constraint.

**Alternatives considered**:
- Read a `mostro-rates` event from a relay: rejected without a trusted instance
  pubkey; anyone could publish a misleading rate.
- Hardcode a rate: rejected; it goes stale immediately and teaches the wrong
  model.
- Block publishing when the rate is missing: rejected; the order is fixed-price
  and does not depend on the rate.

## D16. Optional numeric reputation (v0.3)

**Decision**: Store reputation as signed Nostr events, kind `38384`
(addressable), with `d = tradeId`, `p = ratee`, `t = arkade-p2p-rating`,
`role`, `outcome`, an evidence `txid`, and a numeric 1–5 rating in the content.
Only the two parties of a terminal, funded trade can publish. The client
verifies the signature and that the event id matches its content, rejects
self-ratings, deduplicates by `(author, tradeId)` keeping the newest event, and
shows the average, the count, and the number of distinct counterparties.
The local database only remembers which trades this device already rated.

**Why Nostr and not SQLite**: a local-only score is lost on reinstall and is
invisible to other peers. Signed events survive if the user restores the same
mnemonic, because the Nostr pubkey is the identity anchor. The local database
is only a cache/marker.

**Threat model and mitigations**:

| Threat | Mitigation in this version | Residual risk |
|---|---|---|
| Sybil / fake identities | Require a terminal trade with txid; show distinct counterparties | Keys are free; on testnet evidence is cheap |
| Forged or tampered events | Verify signature and recompute the event hash against `id` | Compromised rater key can still sign |
| Self-rating | Reject `event.pubkey === ratee` | Colluding pairs can rate each other |
| Duplicate or replayed ratings | Addressable `d`, dedupe by `(author, tradeId)` | Same author can rate many trades |
| Free-text abuse | Content is only `{"rating": n}` | None in-app |
| Privacy | No amounts, payment method, or text; only pubkeys and txids | Public link between two pubkeys and a trade |
| Relay inconsistency | Fetch from the configured relay set; ignore invalid events | Different relays may show different totals |
| Falsa garantía | UI shows count + distinct counterparties and an explicit warning | Users may still over-trust stars |
| Retaliation | Rating only after the terminal state | Ratings are public immediately; no blind period yet |

**Explicitly not implemented**: comments, weighted scores, reputation-gated
orders, moderation, and Sybil-resistant proofs. Those would need a daemon, a
central service, or a much larger protocol and are out of scope for a teaching
client.

## D17. Arbitration with a known panel (v0.4 spike)

**Decision**: A disputed escrow is resolved by **one of N known arbiters** whose
Arkade pubkeys are fixed in the contract at creation. Each arbiter gets its own
covenant branch (`resolve<Name>`) with the **same** decision: pay the buyer.
There is no arbiter refund branch; the seller keeps the existing timeout
`cancel`. The panel is curated off-chain (each arbiter has a published
`arkade-p2p:arbiter:<nostrPubkey>` attestation binding its npub to its Arkade
key), so membership is a social choice, not an on-chain registry. Rotation
happens **between trades** by versioning the curated list; an open escrow keeps
its panel.

**Why a panel and not one arbiter**: the user's requirement is that a dispute
does not depend on one specific person being online. With 1-of-N, any single
member can resolve, so availability improves while the decision stays unique
because every branch releases to the same destination.

**Why not "Asset as Contract ID" (`assetId` + `migrate`, 1-de-3)**: that pattern
exists to make a **reusable fact** rotatable without changing consumers (prices,
`MedianBtcUsdOracle`). An arbiter authorization is a **one-shot decision tied to
a trade**, so the pattern breaks the binding: a signature over an identity
output is not tied to the `tradeId`, and one identity coin can be spent once per
Arkade transaction, serializing every dispute behind a single global UTXO. It
also reintroduces the keys into the escrow if the escrow must verify a signer,
and its `migrate` cannot run in the same transaction as a resolution
(`tx.numInputs == 1`). Recorded so it is not reintroduced.

**Why not `checkMultisig(..., 1)`**: the compiler requires the signature array
to have exactly as many elements as the key array, so a 1-of-3 cannot pass one
signature. Measured with `@arkade-os/compiler` 0.1.1:

| Variant | Compiles | Error / result |
|---|---|---|
| 1-of-3, one branch per arbiter | yes | 6 functions: `complete`, `cancel`, `unilateral`, 3 × `resolve*` |
| 1-of-5, one branch per arbiter | yes | the panel scales |
| `pubkey[3]` + spender-chosen `signerIndex` | yes | works, but the index is chosen by the spender: less auditable, no benefit |
| `checkMultisig([a,b,c], [sig], 1)` | no | `checkMultisig operand has 1 elements, expected 3` |
| `checkMultisig([a,b,c], signature[2], 2)` | no | `expected 'signature[3]'` |

**Message domain**: `resolveMessageHash = sha256(sha256("arkade-p2p:resolve:" +
tradeId))`, separate from `arkade-p2p:release:<tradeId>`, so a release
attestation can never satisfy a resolve branch or vice versa. The contract
stores the double hash, like the existing release path.

**Network validation (mutinynet, 2026-12-07)**: with disposable keys and
10,000 sats, the seller funded the contract and **Braulio alone** resolved it.
`fundingTxid 5a7528cb…68126`, `resolveTxid e1ab51fb…317a`,
`programHash 29690bf1…7b66`. The buyer received the sats and the escrow was
left with no outputs (`status`: `escrowUtxos: []`, buyer 10,000, seller 0).
This confirms that the emulator accepts a single-signature
covenant branch chosen among several, which was the open question.

**Cancel validation (same day, second escrow)**: with `timeoutAt` already in
the past, the seller funded
`0d331225…b7ed` and `cancel` returned the 10,000 sats to the seller without any
signature (`cancelTxid 3d84b31b…066d`; final `status`: escrow empty, seller
10,000, buyer 0). The operator accepts funding a contract whose timeout has
already elapsed, so the seller's exit is available immediately. This closes the
three paths: `complete` (v0.1), `resolve` (any one arbiter), and `cancel`
(timeout).

**Threat model**:

| Threat | Handling | Residual risk |
|---|---|---|
| One arbiter decides alone | Accepted by design: 1-of-N improves liveness | A malicious arbiter can release to the buyer; the seller's recourse is the timeout |
| Two arbiters sign different decisions | Impossible: all branches only pay the buyer | — |
| Race between two valid resolutions | Harmless: same destination; the second finds nothing to spend | — |
| Arbiter offline | Another panel member signs; worst case the seller waits for `cancel` | A buyer who already paid fiat depends on at least one arbiter responding |
| Compromised arbiter key | Removed from the curated list for **new** trades | Open escrows keep the compromised key until `cancel`/`unilateral` |
| Fake arbiter identity | The app only accepts keys with a valid npub↔Arkade attestation from the curated list | Attestation proves control of the npub, not honesty |
| Signature replay | Outputs are fixed by the covenant, so replay can only force the same release to that escrow's buyer. The digest is bound to `tradeId`, not to the escrow address | Two escrows created with the same `tradeId` would share an authorization; v0.4 should bind `tradeId` + both party keys + amount |
| Dispute silence | `resolve` is pushed by the arbiter when its app is open; there is no push without a daemon | An offline arbiter may not see the dispute promptly |

**Costs**: each branch adds script size to the address, and every resolution is
one covenant spend with the same fee profile as `complete`. Five branches
compile but were not measured against the practical address/PSBT limits.

**Out of scope for the spike**: the app UI, the dispute DM exchange (NIP-17),
the attestation publication, the curated list format, and the v0.4 migration of
`agreement.ts`/`release.ts`. Production changes must bump `programHash`,
`runtimeProgramHash`, and the agreement fields together.

## D18. Arbiter identity and key visibility (v0.4)

**Decision**: There is no arbiter account, role flag, or second identity type.
Every installation derives **one** identity from its mnemonic: the Nostr key at
`m/44'/1237'/0'/0/0` (NIP-06) and the Arkade key from the SDK's
`MnemonicIdentity`. An arbiter is a user whose npub is on the curated list and
whose Arkade pubkey is bound to it by a signed attestation. The role is
therefore **derived from public data at runtime**, never stored on the device:
if the npub appears on the list, the app shows the dispute inbox; if it is
removed, the inbox disappears without an update.

**Key visibility**: the account screen now shows the Arkade public key next to
the seed, the Arkade address, and the npub, with a short fingerprint
(`src/lib/identity/format.ts`, `shortKey`). This is the value the arbiter needs
to publish its attestation and the value a taker compares against the curated
list. It is a public key: displaying it does not weaken anything, and it cannot
move sats. The private key never leaves the device and is never displayed.

**Why the panel is denormalized**: orders and the agreement carry the three
npubs and the three Arkade keys explicitly, so verification does not depend on
the list state at take time. The list is discovery and curation, not an on-chain
registry. A taker verifies each attestation against the key in the order; the
list only constrains the maker so it cannot nominate keys nobody vouches for.

**Bootstrap**: the APK ships the maintainer's npub plus a fallback list of three
arbiters, so the first run works without network and the community can rotate
members by publishing a newer signed list. The list is monotonic in `version`
to reject rollbacks, cached as last-good, and never authoritative over the
escrow keys themselves.

**Rotating keys and role hygiene**: an arbiter that loses or rotates its Arkade
key publishes a new attestation (the event is addressed by `d = arkadePubkey`,
so old attestations remain verifiable for open escrows). Because the arbiter
only signs messages and needs no funds, the recommendation is to use a
**dedicated mnemonic** (separate device or profile) for the arbiter role. That
keeps a compromised arbiter key away from the user's wallet and avoids linking
their disputes to their own trades. The app already supports create/restore, so
this needs no code.

**Optional hardening**: the seed is revealed on the account screen with a
single button. Requiring the passphrase again before revealing it would be a
reasonable v0.4 improvement; it is not part of this change.

**Open for D19**: the attestation event fields, the signed list format, dispute
DMs (NIP-17), attachments, and how the arbiter verifies that the escrow is
funded before accepting a dispute.

## D19. Mandatory 1-of-3 panel, attestations, list, and disputes (v0.4)

**Decision**: Every v0.4 order carries a **mandatory panel of three** known
arbiters, and any **one** of them can resolve a dispute. There is no
"order without arbitration": one contract, one `programHash`, one take flow, and
no per-order branch. The panel is chosen from a **signed Nostr list**; the
three npubs and their Arkade keys travel **inside the order and the agreement**,
so verification never depends on the list state at take time.

**Contract**: `escrow.ark` keeps `complete`, `cancel`, and the 2-of-2
`unilateral` exit unchanged and adds three covenant branches
`resolveAna`, `resolveBraulio`, `resolveCarmen`, all paying the buyer and
replicating the surplus rule of `complete`. The resolve digest is
**domain-separated and bound to the escrow**:

```text
arkade-p2p:resolve:<tradeId>:<sellerArkadePk>:<buyerArkadePk>:<sats>
stored as sha256(sha256(text))
```

This closes the replay caveat from D17: a signature cannot authorize a
different escrow that reuses the trade id. The release digest stays as it is
because the seller's `complete` can only ever pay the buyer of that same
contract.

**Order tags**: three `["arbiter", pubkeyHex, arkadePubkey]` tags (hex, like every
other key in the protocol; the UI renders the npub form) in NIP-69 kind
`38383`. The agreement sorts the three keys ascending and pins them, so both
peers derive the same address and the same `parametersHash`.

**Attestation**: kind `38385`, addressable with `d = arkadePubkey`, tags
`["t", "arkade-p2p-arbiter"]` and `["n", "mutinynet"]`, content
`{arkadePubkey, network, since, statement}`. The client accepts it only if:
the event pubkey is the npub in the order/list, `id === getEventHash(event)` and
the signature verifies, `d` and `content.arkadePubkey` both equal the key in the
order, `n` matches the network, and `since` is not in the future. The
attestation proves **control of the npub over that Arkade key**, not honesty.

**List**: kind `38386`, addressable with `d = "arkade-p2p:arbiters:mutinynet"`,
signed by the maintainer npub baked into the APK. Content:

```json
{"version":3,"updatedAt":1796600000,"network":"mutinynet",
 "members":[{"pubkey":"7e93…","arkadePubkey":"7e93…","name":"Ana"}]}
```

Rules: exactly three members; `version` must be greater than the cached one
(rollback rejection); the last good list is kept on failure; a fallback list is
embedded so the first run works offline. A dead maintainer does not brick the
app: the user can still add an arbiter manually by npub, with an explicit
warning, and the attestation check is unchanged.

**Dispute flow**: only the **buyer** opens a dispute, because the arbiter can
only release to the buyer; a seller opening one gains nothing. The app sends a
NIP-17 DM to **each** of the three arbiters with a typed envelope
(`dispute_open`: tradeId, orderId, escrowAddress, fundingTxid, sats,
timeoutAt, reason, optional evidence). The arbiter, before accepting, verifies
that the escrow address actually holds a funded output on the operator; that
blocks invented disputes and spam. Replies are free-form in two 1:1 threads
(arbiter↔buyer, arbiter↔seller); there is no group. When an arbiter resolves, it
sends `dispute_resolved` with the txid to the other two and to both parties, so
duplicate work stops (the second resolution would find no output anyway).
Disputes are private: no public dispute event exists.

**Attachments**: NIP-17 kind `15` file messages with an encrypted blob on a
Blossom server (hash, size, mime, and the key/nonce in the rumor). Hard cap of
1 MB after compression. If the upload fails, the app tells the user to send the
text instead; it never falls back to a third-party link. The UI warns that
screenshots may contain personal data and that the arbiter and the other party
will see them.

**Timeout and UI**: the absolute timeout does not change. The buyer sees a
countdown and a warning to open the dispute with margin; the arbiter sees the
dispute queue sorted by remaining time. `resolve` works before and after the
timeout; if the seller cancels first, the escrow is gone. The asymmetry is
documented in the UI: the seller funded the escrow, so a malicious arbiter can
release early, and the buyer who already paid fiat depends on at least one
arbiter answering.

**Anti-patterns rejected**: threshold `checkMultisig` (compiler requires one
signature per key), spender-chosen `signerIndex` (less auditable), asset-based
identity with `migrate` (breaks trade binding and serializes disputes), and a
public dispute feed (leaks the parties' evidence).

**Out of scope for v0.4**: arbiter fees, bonds, appeals, multiple dispute
rounds, on-chain dispute state, push notifications, and automatic arbitration.

**Implementation state (T104/T105)**: the production contract already has the
three `resolve` branches (new `programHash`
`a210f6b823f5873db4d6142cb83d4e08a5fb879dbf594cbb516948868b0a751f`), and the
agreement is now version 2: it pins the sorted panel, the resolve text, its
hash, and the double hash the contract compares. The panel is validated as
sorted, unique, exactly three, and disjoint from both parties. Storage migration
3 adds the redundant columns and `arbiter_list_cache`. Until T107/T108 land,
`take.ts` uses `src/constants/arbiters.ts` (three **deterministic toy keys**
derived from `sha256("arkade-p2p:demo-arbiter:v1:<n>")`): fine for mutinynet,
worthless as protection, and to be replaced by the curated list before any
serious use.

**Implementation state (T106/T103)**: the attestation module
(`src/lib/arbiters/attestation.ts`) builds kind `38385` with the three tags and
the JSON content above, and `parseAttestationEvent` rejects a wrong kind, a
tampered `id`, a bad signature, a `d`/content mismatch, a non-mutinynet network,
a `since` more than 300 s in the future, a duplicate `d`/`n` tag, an empty or
oversized statement, and a signer or Arkade key that differs from the expected
one. It returns `null` instead of throwing because the event comes from a relay.
The account screen has a "Modo árbitro" card that publishes the attestation and
shows its event id; republishing after a key rotation creates a new addressable
event under the new `d` and leaves the old one verifiable. The maintainer npub
that will sign the curated list is pinned in `src/constants/arbiters.ts`.

**Implementation state (T107)**: `src/lib/arbiters/list.ts` builds and verifies
kind `38386` with the same rules as the spec (kind, recomputed id, signature,
maintainer, `d`, `t`, `n`, exactly three unique members, bounded names, future
`updatedAt` rejected). `pickLatestArbiterList` keeps the highest version;
`chooseArbiterList` refuses a fetched version that does not exceed the cache
(rollback) and falls back to the cache and then to the embedded list;
`resolveArbiterList` never throws on network failure. Migration 3's
`arbiter_list_cache` stores the last good list. `scripts/publish-arbiters.mjs`
(`npm run publish:arbiters`) signs the three demo attestations with their
deterministic keys and the list with `ARBITER_LIST_NSEC` from the environment;
the nsec is never printed. Use `--dry-run` to inspect the events and `--version`
to raise the monotonic version.

## Open validation checklist

- [x] Compile `escrow.ark` with `@arkade-os/compiler` 0.1.1 and SDK 0.5.15.
- [x] Derive the same escrow address from the committed program after a JSON
  round-trip (two independent derivations in the Phase 1 spike).
- [x] Create the contract on mutinynet and verify `contract.getUtxos()` after
  funding. Validated end-to-end from the app and reported by the user on
  2026-12-05.
- [x] Release with `complete` using the seller's attestation and verify the
  buyer receives the sats. The user reported the operator accepted the spend
  and the buyer's balance updated on 2026-12-05.
- [ ] Cancel a second escrow after a short timeout and verify the seller
  receives the sats. Runbook in `quickstart.md` §7 (T048).
- [x] Confirm that no per-spend fee breaks `complete` or `cancel`. The live
  operator reports `txFeeRate = 0`, `intentFee.offchainInput` of 0.2% for
  far-future expiries, and dust 330 sats; the observed release settled without
  breaking the payout.
- [x] Confirm the minimum practical timeout accepted by the emulator. The
  emulator accepts shorter absolute timeouts, but 120 seconds leaves no margin
  to fund and confirm the deposit; 180 seconds worked for the T048 cancel run.
  The app now enforces 180 seconds as the minimum.
- [x] Confirm NIP-69 order visibility and NIP-17 DM delivery through the chosen
  relays. Publish, take, and trade DMs worked between two devices on
  2026-12-05.
- [ ] Confirm Expo SQLite, SecureStore, and biometrics on API 26+.
- [x] Confirm the Android workflow builds without a local Android SDK.
- [x] Confirm the APK installs and runs on a physical Android device.
