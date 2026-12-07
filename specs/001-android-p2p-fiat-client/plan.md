# Implementation Plan: Android P2P Fiat Client with Arkade Escrow

**Branch**: `001-android-p2p-fiat-client` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/001-android-p2p-fiat-client/spec.md`

## Summary

Build a small, installable Android APK that lets two peers trade sats for fiat
on mutinynet using an Arkade covenant escrow. The app is client-only: it talks
directly to Nostr relays and to the mutinynet operator and emulator, keeps keys
in an encrypted vault backed by Android Keystore, and persists trade state in
local SQLite. Version 1 supports fixed price, CUP/USD/EUR, free-text payment
preference, release by the sats seller, and cancel after a short timeout. There
is no independent arbiter, no fee, no bond, no market-rate oracle, and no
backend. The APK is built entirely by GitHub Actions and published as an
artifact.

The stack mirrors the proven `~/canoark` project: Expo 58, React Native 0.88.1,
`@arkade-os/sdk` 0.5.15, `expo-secure-store`, `expo-sqlite`, `expo prebuild`,
and Gradle in GitHub Actions. This produces a native Android APK with no
WebView and no DOM. The SDK is `0.5.15` rather than canoark's `0.5.13` because
`0.5.13` rejects the artifacts emitted by `@arkade-os/compiler` 0.1.1.

## Technical Context

**Language/Version**: TypeScript 5.x, Expo 58, React Native 0.88.1, React
19.3.1, Node 22, Java 17.

**Primary Dependencies**: `@arkade-os/sdk` 0.5.15, `@arkade-os/compiler` 0.1.1
(build-time only), `nostr-tools` 2.24.1, `expo-secure-store`, `expo-sqlite`,
`expo-crypto`, `expo-router`, `@noble/hashes`, `@noble/ciphers`,
`@scure/bip39`, `zod`.

**Storage**: `expo-sqlite` with the SDK SQLite contract repository plus app
tables for orders, trades, messages, settings, outbox, and cursors. Secrets live
in an encrypted vault in `expo-secure-store` backed by Android Keystore; the
database stores no mnemonic or private key.

**Testing**: Jest 30 with `jest-expo` 58 and `sql.js` for real SQLite in memory,
using the real SDK packages and mocking only native boundaries (`expo-sqlite`,
`expo-secure-store`, `expo-crypto`). A Node 22 spike compiles the escrow and
exercises fund, release, and cancel against mutinynet. Manual two-device
end-to-end verification on mutinynet. No local Android build is required.

**Target Platform**: Android 8.0 (API 26) or newer, mutinynet only in this
version.

**Project Type**: Mobile application (single project, client-only, no WebView).

**Performance Goals**: App cold start under 3 seconds on a mid-range device;
local actions acknowledge in under 2 seconds; no throughput target beyond a
handful of concurrent trades.

**Constraints**: No backend and no daemon; no local dependency installation for
builds; no secrets in logs; mainnet disabled; educational prototype; fiat
payment is outside the app; no remote code or dynamic JS updates.

**Scale/Scope**: Teaching scale, 2-10 peers, one active trade per device at a
time. Small UI surface: onboarding, order book, create order, trade detail,
chat, settings, backup.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Gate | Status |
|---|---|---|
| I. Non-Custodial Escrow | Escrow is an Arkade covenant with `complete`, `cancel`, and `unilateral` paths. `complete` pays the buyer when the sats seller, as release authority, signs the trade-specific attestation. `cancel` pays the seller after the pinned timeout. Destinations are fixed by the covenant. There is no independent arbiter path in v1. Both peers derive the same address and reject a mismatch. | PASS |
| II. Keys Stay on the User's Device | Embedded signer inside the APK; mnemonic encrypted in `expo-secure-store` backed by Android Keystore; screen lock optional and off by default for mutinynet testing (the mnemonic stays in the OS secure store for quick unlock); when enabled it asks for the passphrase on launch and auto-locks after 10 minutes in the background, clearing memory; optional biometrics; no hosted signing; no secret logging. The mnemonic is decrypted into the React Native JS runtime while unlocked; there is no DOM or WebView, and no remote code. This residual risk is accepted for v1. | PASS |
| III. Validate All Untrusted Input at Runtime | Every relay event, NIP-17 DM, order, escrow parameter, program hash, and settings value is validated with runtime schemas before use. | PASS |
| IV. Versioned Protocol Interoperability | Orders use NIP-69 kind `38383` with standard tags; messages use NIP-17 gift-wrapped kind `1059` carrying an inner kind `14`; the escrow agreement carries `escrowVersion: 1` and the compiled program hash; unknown versions are rejected. | PASS |
| V. Durable State and Recovery | SQLite with migrations; idempotent event application; state reconciled on restart; no terminal transition applied twice. | PASS |

No violations. The client-only profile is supported by constitution v2.0.0. The
JavaScript runtime is an implementation detail of the embedded signer, not a
governance exception. Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/001-android-p2p-fiat-client/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── escrow-agreement.md
│   ├── nostr-events.md
│   └── state-machine.md
└── checklists/
    └── requirements.md
```

`tasks.md` is generated by `/speckit.tasks`.

### Source Code (repository root)

```text
arkade-p2p-lite/
├── src/
│   ├── app/                     # expo-router routes
│   │   ├── _layout.tsx
│   │   ├── index.tsx            # order book
│   │   ├── welcome.tsx
│   │   ├── create.tsx
│   │   ├── restore.tsx
│   │   ├── unlock.tsx
│   │   ├── order/new.tsx
│   │   ├── trade/[id].tsx
│   │   └── settings.tsx
│   ├── components/              # Reusable UI
│   ├── constants/network.ts     # mutinynet endpoints and guards
│   ├── lib/
│   │   ├── arkade/              # Wallet session and contract client
│   │   ├── escrow/              # Agreement, derive, fund, release, cancel
│   │   ├── nostr/               # Relays, NIP-69 orders, NIP-17 DMs, outbox
│   │   ├── storage/             # SQLite schema, migrations, repositories
│   │   ├── trade/               # State machine and reconciliation
│   │   └── validation/          # Runtime schemas
│   ├── polyfills/webcrypto.ts
│   └── types/
├── contracts/
│   ├── escrow.ark               # Versioned covenant source
│   ├── escrow.program.json      # Compiled Program, committed
│   └── escrow.meta.json         # Fingerprint, source hash, program hash
├── scripts/
│   ├── compile-escrow.mjs       # Compiles the .ark source in Node 22
│   └── spike-escrow.mjs         # Mutinynet fund/release/cancel spike
├── test/                        # Jest tests
├── app.json
├── index.js                     # Polyfills before expo-router/entry
├── package.json
├── package-lock.json
├── tsconfig.json
└── jest.config.js

.github/workflows/
├── android.yml                  # Builds the APK and uploads the artifact
└── escrow.yml                   # Compiles and verifies the artifact
```

**Structure Decision**: A new `arkade-p2p-lite/` project keeps the educational
client isolated from the existing daemon-backed projects. The existing
`arkade-p2p-nostr` client is not modified. The Android workflow lives at the
repository root and uses `arkade-p2p-lite` as its working directory. `android/`
is generated by `expo prebuild` and is not committed, matching the reference
project.

## Escrow Design

The escrow is the official Arkade `Escrow` contract, copied byte-for-byte from
[`/vaults/reference/escrow`](https://docs.arkadeos.com/vaults/reference/escrow).
Only the role bindings change:

| Role | Party |
|---|---|
| `partyA` (funds, receives on cancel) | sats seller |
| `partyB` (receives on release) | fiat buyer |
| release authority (`oraclePk`) | sats seller |
| timeout | absolute Unix seconds, pinned in the agreement |
| unilateral exit | buyer and seller, after the operator's exit delay |

Spending paths, as enforced by the contract and the operator's emulator:

- `complete(oracleMsg, oracleSig)`: single input. Requires
  `sha256(oracleMsg) == oracleMessageHash` and `oracleSig` to be the seller's
  BIP340 signature over `oracleMsg`. Output 0 pays at least `amount` to the
  buyer's payout script. A surplus above dust pays the seller on output 1.
- `cancel()`: single input, valid at or after `timeoutAt` on the operator's
  enclave clock. Pays the whole input to the seller.
- `unilateral(partyASig, partyBSig)`: emergency exit after the operator's exit
  delay; both parties sign.

`oracleMsg` is 32 bytes, so the agreement pins three fields:
`releaseMessageText = "arkade-p2p:release:<tradeId>"`,
`releaseMessageHash = sha256(text)`, and
`oracleMessageHash = sha256(releaseMessageHash)`. The seller signs
`releaseMessageHash`.

The compiled program is generated in CI from `contracts/escrow.ark` and
compared with the committed `contracts/escrow.program.json` and
`contracts/escrow.meta.json`. The app revives the tagged `bigint`s and passes
the program directly to `client.contract`; the compiler never runs on the
device.

Note on naming: the Arkade documentation calls `partyA` the "buyer" because it
funds the escrow and receives a refund. In this feature the funder is the sats
seller and the recipient is the fiat buyer. The UI MUST label the parties by
their economic role, not by the documentation's BTC-side naming.

## Phase 0: Research

See [research.md](./research.md). Key decisions to validate with the spike:

- `@arkade-os/compiler` 0.1.1 compiles `escrow.ark` in Node 22 with SDK 0.5.15.
- The mutinynet operator and emulator accept `client.contract`, `complete`, and
  `cancel`, and the escrow address is stable across both peers.
- Offchain spends of the covenant do not require a fee that would make
  `complete` or `cancel` fail.
- The minimum practical timeout accepted by the emulator.
- NIP-69 order visibility and NIP-17 DM delivery through the selected relays.
- Expo SQLite and SecureStore behavior on API 26+.

## Phase 1: Design and Contracts

- [escrow-agreement.md](./contracts/escrow-agreement.md): canonical parameters,
  program hash, timeout, payout scripts, address derivation, and rejection
  rules.
- [nostr-events.md](./contracts/nostr-events.md): NIP-69 order tags, NIP-17 DM
  envelope, and trade-state messages.
- [state-machine.md](./contracts/state-machine.md): allowed states, transitions,
  and terminal guards.
- [data-model.md](./data-model.md): SQLite tables, indexes, and relationships.

## Phase 2: Tasks

Generated by `/speckit.tasks` after this plan is reviewed.

## v0.2 Delta: Reference Exchange Rates

- **Source**: Yadio HTTPS (`/exrates/BTC`) because this is a client-only build
  with no Mostro daemon and no trusted Nostr rate signer.
- **Cache**: JSON map in the `settings` table (`rates.cache.v1`), fresh for one
  hour, with manual refresh and stale-cache fallback.
- **Use**: a reference line ("1 BTC = X CUR") and a "calculate sats from fiat"
  helper in the new-order form. No change to NIP-69 tags, the agreement, the
  escrow, or the state machine.
- **Explicitly out of scope**: market-rate orders, premium, and pricing at
  trade time.
- **Code**: `arkade-p2p-lite/src/lib/rates/index.ts`,
  `arkade-p2p-lite/src/app/order/new.tsx`,
  `arkade-p2p-lite/test/rates.test.ts`.

## v0.3 Delta: Optional Numeric Reputation

- **Event**: kind `38384`, addressable with `d = tradeId`, `p = ratee`,
  `t = arkade-p2p-rating`, plus `role`, `outcome`, and evidence `txid`.
- **Rules**: only the two parties of a terminal funded trade; one rating per
  author and trade; 1–5 only; no free text or personal data.
- **Verification**: signature, event id against content, expected ratee,
  non-self rating, numeric range, and dedupe by `(author, tradeId)`.
- **Display**: average, count, distinct counterparties, and a warning that it
  is not an escrow guarantee.
- **Code**: `arkade-p2p-lite/src/lib/reputation/index.ts`,
  `arkade-p2p-lite/src/lib/nostr/client.ts`,
  `arkade-p2p-lite/src/app/trade/[id].tsx`,
  `arkade-p2p-lite/test/reputation.test.ts`.

## v0.4 Delta: Arbitration with a Known Panel

- **Panel**: exactly three arbiters per order; any one resolves. No order can
  skip arbitration, so there is one contract and one take flow.
- **Contract**: `resolve<Name>` branch per arbiter, all paying the buyer and
  replicating `complete`'s surplus rule. Resolve message bound to trade id, both
  Arkade party keys, and sats: `arkade-p2p:resolve:<tradeId>:<sellerPk>:<buyerPk>:<sats>`.
  The seller keeps `cancel` after the timeout.
- **Discovery**: attestation kind `38385` (`d = arkadePubkey`) and
  maintainer-signed list kind `38386`, versioned, cached, with an embedded
  fallback. The order and agreement pin the three keys; the list never gates a
  spend.
- **Dispute**: buyer-initiated, private NIP-17 to each arbiter, no public
  event; arbiter verifies the escrow is funded before accepting; attachments
  are NIP-17 kind 15 with an encrypted blob and a hard size cap.
- **UI**: timeout countdown and warning, a separate dispute thread per party,
  and an arbiter inbox ordered by remaining time.
- **Code**: `arkade-p2p-lite/contracts/escrow.ark`,
  `src/lib/escrow/agreement.ts`, `src/lib/arbiters/*` (attestation, list),
  `src/lib/dispute/*`, `src/lib/nostr/client.ts`,
  `src/app/trade/[id].tsx`, `src/app/arbiter.tsx`.
- **Validation**: three-device mutinynet run for resolve by each single member
  (already proven for a single arbiter in the D17 spike) and a no-response run
  that ends in `cancel`.

## Complexity Tracking

No constitutional violations. The client-only profile is explicitly supported
by constitution v2.0.0. The residual risk of decrypting the mnemonic into the
React Native JS runtime is documented and accepted for v1. A native Kotlin
signer behind a `DescriptorProvider` is the documented hardening path if the
project later requires keys to never enter JS.
