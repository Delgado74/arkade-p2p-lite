---
description: "Task list for the Android P2P fiat client"
---

# Tasks: Android P2P Fiat Client with Arkade Escrow

**Input**: Design documents from `specs/001-android-p2p-fiat-client/`

**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md),
[research.md](./research.md), [data-model.md](./data-model.md),
[contracts/](./contracts/)

**Tests**: Unit tests are required for parsers, validators, agreement
canonicalization, address comparison, and state transitions. The covenant and
operator integration are covered by a Node spike and manual two-device runs on
mutinynet.

**Organization**: Tasks are grouped by user story. Each story is independently
testable with the setup described in the spec.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: US1, US2, US3, US4, US5
- Every task includes an exact file path.

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Create the Expo/React Native project, the escrow program pipeline,
and the CI builds.

- [x] T001 Create `arkade-p2p-lite/` with Expo 58, React Native 0.88.1, React 19.3.1, TypeScript, and `expo-router` in `arkade-p2p-lite/package.json`, `arkade-p2p-lite/app.json`, `arkade-p2p-lite/index.js`, `arkade-p2p-lite/tsconfig.json`, and `arkade-p2p-lite/babel.config.js`.
- [x] T002 Add pinned dependencies in `arkade-p2p-lite/package.json`: `@arkade-os/sdk` 0.5.15, `@arkade-os/compiler` 0.1.1 (dev), `nostr-tools` 2.24.1 exact, `expo-secure-store`, `expo-sqlite`, `expo-crypto`, `expo-router`, `@noble/hashes`, `@noble/ciphers`, `@scure/bip39`, and `zod`; commit `arkade-p2p-lite/package-lock.json`.
- [x] T003 [P] Configure Jest 30 (babel-jest + `babel-preset-expo`), ESLint 9 with `eslint-config-expo`, and the `typecheck`/`lint`/`test` scripts in `arkade-p2p-lite/jest.config.js`, `arkade-p2p-lite/eslint.config.js`, `arkade-p2p-lite/tsconfig.json`, and `arkade-p2p-lite/package.json`.
- [x] T004 [P] Add the crypto polyfills in `arkade-p2p-lite/index.js` and `arkade-p2p-lite/src/polyfills/webcrypto.ts`, using `require` before `expo-router/entry`.
- [x] T005 [P] Create the mutinynet network constants and mainnet guard in `arkade-p2p-lite/src/constants/network.ts`.
- [x] T006 Create `.github/workflows/android.yml` with Node 22, Java 17, Android SDK, `npm ci`, `npx expo prebuild --platform android --clean --no-install`, `./gradlew assembleRelease` (arm64-v8a, debug-keystore signed for sideload), signature/ABI verification, and `actions/upload-artifact`.
- [x] T007 Create `.github/workflows/escrow.yml` with Node 22, `npm ci`, `npm run compile:escrow -- --check`, program hash verification, and an optional `npm run spike:escrow` job.
- [x] T008 Add `.gitignore` entries for `arkade-p2p-lite/node_modules/`, `arkade-p2p-lite/.expo/`, `arkade-p2p-lite/android/`, `arkade-p2p-lite/dist/`, `*.jks`, and `.env.local`.
- [x] T009 Copy the official `Escrow` contract verbatim from `https://docs.arkadeos.com/vaults/reference/escrow` into `arkade-p2p-lite/contracts/escrow.ark`, and implement `arkade-p2p-lite/scripts/compile-escrow.mjs` with `compile` from `@arkade-os/sdk/compiler`.
- [x] T010 Generate and commit `arkade-p2p-lite/contracts/escrow.program.json` and `arkade-p2p-lite/contracts/escrow.meta.json` with `npm run compile:escrow`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Shared infrastructure required by every user story.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [x] T011 Implement the SQLite schema and migrations from `data-model.md` in `arkade-p2p-lite/src/lib/storage/schema.ts` and `arkade-p2p-lite/src/lib/storage/migrations.ts`.
- [x] T012 [P] Implement repositories for orders, trades, escrow agreements, messages, processed events, settings, outbox, and cursors in `arkade-p2p-lite/src/lib/storage/repositories.ts`.
- [x] T013 [P] Implement runtime schemas for orders, currencies, payment methods, trade envelopes, and escrow parameters in `arkade-p2p-lite/src/lib/validation/schemas.ts`.
- [x] T014 [P] Implement the encrypted vault, passphrase flow, optional biometrics, and auto-lock in `arkade-p2p-lite/src/lib/storage/secureVault.ts`.
- [x] T015 [P] Implement the Arkade session with the SDK service resolver, `EsploraProvider`, the SQLite repositories, and the contract manager in `arkade-p2p-lite/src/lib/arkade/session.ts`.
- [x] T016 [P] Implement the escrow provider interface, runtime hash check, and `$bigint` revival in `arkade-p2p-lite/src/lib/escrow/provider.ts`.
- [x] T017 [P] Implement the Nostr relay client, NIP-69 order publish/subscribe, and NIP-17 DM transport in `arkade-p2p-lite/src/lib/nostr/client.ts` and `arkade-p2p-lite/src/lib/nostr/identity.ts`; outbox and cursor persistence live in the storage layer.
- [x] T018 Implement the settings screen and configuration loader in `arkade-p2p-lite/src/app/settings.tsx` and `arkade-p2p-lite/src/lib/settings.ts`.
- [x] T019 Implement the mutinynet-only guard and educational banner in `arkade-p2p-lite/src/lib/networkGuard.ts` and `arkade-p2p-lite/src/components/TestnetBanner.tsx`, wired into the Arkade session and every key-handling screen.
- [x] T020 [P] Add unit tests for schemas, currency/amount validation, payment-method sanitization, and migrations in `arkade-p2p-lite/test/validation.test.ts` and `arkade-p2p-lite/test/storage.test.ts`.

**Checkpoint**: Foundation ready. Run the escrow spike before story work.

---

## Phase 3: Escrow Spike (Blocking for US2, US3, US4)

**Purpose**: Validate the covenant, the operator, the emulator, and the timeout
on mutinynet before building the trade UI.

- [x] T021 Implement `arkade-p2p-lite/scripts/spike-escrow.mjs`: load the compiled program, connect to mutinynet, derive the escrow address, and provide `address`, `fund`, `complete`, and `cancel` phases (fund the first with exactly `amount`, release with the seller's signature over the 32-byte digest, fund the second, and cancel after a short timeout).
- [x] T022 Run T021 in `.github/workflows/escrow.yml` and record the results in `specs/001-android-p2p-fiat-client/research.md`: operator keys, exit delay, minimum timeout, fees, and txids. Recorded in `research.md` D12: server/emulator keys, `unilateralExitDelay = 2048`, dust 330 sats, fee formula, the 180-second practical minimum, and funding/release/cancel txids from the two-device runs.
- [x] T023 Update `specs/001-android-p2p-fiat-client/contracts/escrow-agreement.md` and `arkade-p2p-lite/src/constants/network.ts` with the validated timeout range and endpoints. Live values matched the committed constants, so no endpoint change was needed; the unused `DEFAULT_LOCK_AFTER_MINUTES = 5` constant was removed during T059 because the lock is fixed at 10 minutes.

**Checkpoint**: The covenant works on mutinynet and both peers derive the same
address. If it does not, stop and revisit the escrow model before US2.

---

## Phase 4: User Story 1 - Create an identity and publish an order (P1) 🎯 MVP

**Goal**: A user can create or import a wallet, confirm a backup, and publish a
fixed-price sell or buy order.

**Independent Test**: Install the APK, create a wallet, publish an order, and
see it in the local book and in a relay query.

- [x] T024 [US1] Implement wallet creation, mnemonic import, key derivation, and the backup confirmation flow in `arkade-p2p-lite/src/lib/identity/wallet.ts`, `arkade-p2p-lite/src/lib/storage/secureVault.ts`, and `arkade-p2p-lite/src/app/create.tsx`.
- [x] T025 [US1] Implement the welcome, restore, and unlock screens in `arkade-p2p-lite/src/app/welcome.tsx`, `arkade-p2p-lite/src/app/restore.tsx`, and `arkade-p2p-lite/src/app/unlock.tsx`.
- [x] T026 [US1] Implement the order creation form in `arkade-p2p-lite/src/app/order/new.tsx`.
- [x] T027 [US1] Implement NIP-69 order event construction, publishing, and status replacement (`pending`, `in-progress`, `success`, `canceled`, `expired`) in `arkade-p2p-lite/src/lib/nostr/orders.ts`.
- [x] T028 [US1] Implement the order book screen and filters in `arkade-p2p-lite/src/app/index.tsx`.
- [x] T029 [US1] Persist published orders and reconcile relay echoes in `arkade-p2p-lite/src/lib/trade/orders.ts`.
- [x] T030 [US1] Add parser and validator tests for order events in `arkade-p2p-lite/test/orders.test.ts`.

**Checkpoint**: US1 works independently.

---

## Phase 5: User Story 2 - Take an order and derive the escrow (P2)

**Goal**: A taker accepts an order and both peers derive the same escrow
address, parameters hash, and program hash before funding.

**Independent Test**: Two devices take the same order and compare the escrow
address and hashes; a mismatch blocks funding.

- [x] T031 [US2] Implement the take flow, sats-seller timeout proposal, `in-progress` order status update, and terms exchange in `arkade-p2p-lite/src/app/trade/[id].tsx` and `arkade-p2p-lite/src/lib/trade/take.ts`; DMs are processed while the app is unlocked and the flow is covered by `arkade-p2p-lite/test/take.test.ts`.
- [x] T032 [US2] Implement deterministic trade id generation in `arkade-p2p-lite/src/lib/trade/ids.ts`.
- [x] T033 [US2] Implement escrow canonicalization, hashing, and validation in `arkade-p2p-lite/src/lib/escrow/agreement.ts`.
- [x] T034 [US2] Implement escrow address derivation from the compiled program in `arkade-p2p-lite/src/lib/escrow/derive.ts`.
- [x] T035 [US2] Implement address, parameters-hash, program-hash, and timeout-window guards in `arkade-p2p-lite/src/lib/trade/guards.ts` (tested in `arkade-p2p-lite/test/guards.test.ts`).
- [x] T036 [US2] Add tests for canonicalization, hash stability, program hash, and address comparison in `arkade-p2p-lite/test/escrow.test.ts` (agreement, ids, state, validation, program, and migrations are covered by `test/*.test.ts`; address comparison still needs an SDK-backed test).

**Checkpoint**: US2 works independently with a pre-seeded order.

---

## Phase 6: User Story 3 - Fund the escrow and release after fiat (P3)

**Goal**: The sats seller funds the escrow, the buyer marks fiat sent, and the
seller releases the sats to the buyer.

**Independent Test**: Fund from an external wallet, see the funding on both
devices, mark fiat sent on the buyer, release, and verify the buyer receives
the sats on mutinynet.

- [x] T037 [US3] Implement external funding verification in `arkade-p2p-lite/src/lib/escrow/fund.ts`: the seller sends sats from its own wallet, either party confirms the exact output against the index, the seller announces `funded`, and the timeout margin is checked for the seller.
- [x] T038 [US3] Implement funded-output verification for the contract script and exact amount in `arkade-p2p-lite/src/lib/escrow/verifyFunding.ts`. Exact amount only; polling helper for index propagation.
- [x] T039 [US3] Implement the `fiat_sent` notification envelope and DM in `arkade-p2p-lite/src/lib/trade/fiatSent.ts`. The notice records state but never releases funds.
- [x] T040 [US3] Implement the seller release attestation over the 32-byte digest and the `complete` submission in `arkade-p2p-lite/src/lib/escrow/release.ts`. Signs `releaseMessageHash` and spends `complete` to the buyer payout script.
- [x] T041 [US3] Implement trade status actions and confirmations in `arkade-p2p-lite/src/app/trade/[id].tsx`. Role-gated fund, fiat-sent, and release buttons; funding/release txids visible.
- [x] T042 [US3] Add unit tests for release guards, attestation hashing, and idempotency in `arkade-p2p-lite/test/release.test.ts`. 12 tests; total 66 passing.
- [x] T043 [US3] Execute the two-device mutinynet release runbook and record the result in `specs/001-android-p2p-fiat-client/quickstart.md`. Validated by the user on 2026-12-05 with the 0.1.6 APK: publish, take, derive, external funding, fiat sent, release, and buyer payout.

**Checkpoint**: US3 works independently with a funded escrow.

---

## Phase 7: User Story 4 - Cancel after the timeout (P4)

**Goal**: The seller can recover the escrow only at or after `timeoutAt`.

**Independent Test**: Fund an escrow, wait for the timeout, cancel, and verify
the seller receives the sats.

- [x] T044 [US4] Implement the timeout display, operator-clock check, and countdown in `arkade-p2p-lite/src/lib/escrow/locktime.ts`. Uses a 60 s conservative margin because the emulator applies its own clock.
- [x] T045 [US4] Implement `cancel` construction and submission in `arkade-p2p-lite/src/lib/escrow/cancel.ts`. Pays the whole input to the seller payout script and announces `refunded`.
- [x] T046 [US4] Enforce terminal-state and timeout guards in `arkade-p2p-lite/src/lib/trade/transitions.ts`. Same-state transitions are idempotent; terminal jumps are rejected.
- [x] T047 [US4] Add tests for timeout boundaries, cancel guards, and terminal idempotency in `arkade-p2p-lite/test/cancel.test.ts`. 8 tests; total 74 passing.
- [x] T048 [US4] Execute the mutinynet cancel runbook and record the result in `specs/001-android-p2p-fiat-client/quickstart.md`. Passed on 2026-12-05 with a 180-second timeout; cancel txid `dd9a0e43cccb70122ee6479ed638c36b13a6404db4c90c6b3c643b66e1eba673`.

**Checkpoint**: US4 works independently.

---

## Phase 8: User Story 5 - Recover an active trade after restart (P5)

**Goal**: Closing or killing the app does not lose the trade state.

**Independent Test**: Start a funded trade, kill the app, reopen it, and
confirm the trade and escrow address are intact.

- [x] T049 [US5] Implement startup reconciliation for non-terminal trades in `arkade-p2p-lite/src/lib/trade/recovery.ts`. Re-derives the escrow, checks the address, and promotes `escrow_derived -> funded` only when the exact output is visible.
- [x] T050 [US5] Implement idempotent event application and the persistent outbox in `arkade-p2p-lite/src/lib/trade/events.ts` and `arkade-p2p-lite/src/lib/nostr/outbox.ts`. `processed_events` deduplicates; signed events retry with capped exponential backoff.
- [x] T051 [US5] Rebuild trade UI state from SQLite on launch in `arkade-p2p-lite/src/app/index.tsx`. The order book shows recent trades from SQLite; reconciliation runs on unlock.
- [x] T052 [US5] Add tests for replay, duplicate event ids, and terminal transition idempotency in `arkade-p2p-lite/test/recovery.test.ts`. 8 tests; total 82 passing.
- [x] T053 [US5] Execute the restart test on a physical device and record the result in `specs/001-android-p2p-fiat-client/quickstart.md`. The active trade, escrow address, and funded state survived a kill/reopen on 2026-12-05.

**Checkpoint**: US5 works independently.

---

## Phase 9: Polish and Cross-Cutting Concerns

- [x] T054 [P] Add the educational warning, no-arbiter warning, and "not production" copy in `arkade-p2p-lite/src/app/welcome.tsx` and `arkade-p2p-lite/src/app/trade/[id].tsx`.
- [x] T055 [P] Audit logs for secrets and remove any accidental key/address logging in `arkade-p2p-lite/src/lib/`. Only relay-close warnings remain; no key, mnemonic, or payload is logged.
- [x] T056 [P] Add a mainnet-disabled test in `arkade-p2p-lite/test/networkGuard.test.ts`.
- [x] T057 [P] Add the CI program verification and hash check step to `.github/workflows/android.yml` and `.github/workflows/escrow.yml`.
- [x] T058 [P] Update `specs/001-android-p2p-fiat-client/quickstart.md` with the exact operator URL, emulator URL, relay list, and timeout used in the validated build.
- [x] T059 Run `/speckit.analyze` and resolve any consistency findings across `spec.md`, `plan.md`, and `tasks.md`. Resolved: SC-005 still said debug APK; FR-026 implied editable endpoints; FR-028 said a configurable lock period; research D9/D10/D14 still described a required passphrase, `assembleDebug`, and a 5-minute default lock; the open validation checklist was stale.

---

## Phase 10: User Story 6 - Inbox, withdrawals, and post-trade cleanup (P6)

**Goal**: Both parties can talk privately from a dedicated inbox, withdraw an
order that nobody took, abort a trade before any sats reach the escrow, and
finished trades disappear from the book with their clock stopped.

**Independent Test**: Publish an order, open the inbox, send a message, take an
order with another identity, abort it before funding, and confirm both order
lists drop it.

- [x] T060 [US6] Persist the refund/payout address supplied by each party: the seller enters a refund address when publishing, the buyer enters a payout address when taking, and the field starts empty so an external wallet can be used. `src/app/order/new.tsx`, `src/app/trade/[id].tsx`, `src/lib/escrow/address.ts`.
- [x] T061 [US6] Implement the private chat envelope and the inbox screen listing conversations with their last message. `src/lib/trade/chat.ts`, `src/app/messages.tsx`, `src/lib/storage/repositories.ts` (`listRecentMessages`).
- [x] T062 [US6] Implement the `cancel` withdrawal of an unpublished order and pre-funding abort of a trade, including the DM notice and order removal. `src/lib/trade/abort.ts`, `src/lib/trade/take.ts`.
- [x] T063 [US6] Close the published order (`success`/`canceled`) when a trade ends and hide terminal trades from the book; stop the timeout clock on terminal states. `src/lib/trade/orders.ts`, `src/lib/escrow/release.ts`, `src/lib/escrow/cancel.ts`, `src/app/index.tsx`, `src/app/trade/[id].tsx`.
- [x] T064 [US6] Add tests for order withdrawal, pre-funding abort, and foreign cancel notices in `arkade-p2p-lite/test/abort.test.ts`.

**Checkpoint**: US6 works independently of funding and adds no new on-chain paths.

---

## Phase 11: User Story 7 - Mostro-style layout and optional screen lock (P7)

**Goal**: Navigate the app like a messenger-style P2P client and make security
friction optional while testing.

**Independent Test**: Open the app without a passphrase, move between LIBRO,
OPERACIONES, and CHAT, see the seed in Cuenta, copy an address, and toggle the
screen lock from Configuración.

- [x] T065 [US7] Make the screen lock optional (off by default), keep the mnemonic in the OS secure store for quick unlock, and fix auto-lock at 10 minutes. `src/lib/settings.ts`, `src/lib/storage/secureVault.ts`, `src/lib/session/SessionProvider.tsx`.
- [x] T066 [US7] Split navigation into LIBRO / OPERACIONES / CHAT tabs plus a side menu with Cuenta, Configuración, and Acerca de. `src/components/AppHeader.tsx`, `src/app/index.tsx`, `src/app/operations.tsx`, `src/app/messages.tsx`, `src/app/account.tsx`, `src/app/settings.tsx`, `src/app/about.tsx`.
- [x] T067 [US7] Move the wallet address and seed to Cuenta with COPIAR buttons; remove the address from the book. `src/app/account.tsx`, `src/components/CopyRow.tsx`.
- [x] T068 [US7] Show only ESCROW / VENDEDOR / COMPRADOR addresses in the trade escrow card, with copy buttons, and role-specific actions: FONDEAR ESCROW and CANCELAR for the seller, FIAT ENVIADO and CANCELAR for the buyer. `src/app/trade/[id].tsx`, `src/app/operations.tsx`.
- [x] T069 [US7] Add settings tests for the optional lock and the fixed 10-minute auto-lock. `arkade-p2p-lite/test/settings.test.ts`.

**Checkpoint**: US7 reshapes the UI without changing protocol or escrow paths.

---

## Phase 12: Bugfixes - reliable take delivery and chat separation

**Goal**: Guarantee that the maker sees a take without leaving the screen or
restarting, recover from lost DMs, and keep chat out of Operaciones.

- [x] T070 [BUG] Poll the trade screen from SQLite even before a trade row exists so the maker sees a take while the screen is open; show `syncError` when an incoming envelope fails. `src/app/trade/[id].tsx`, `src/lib/session/SessionProvider.tsx`.
- [x] T071 [BUG] Re-send the taker's request every 15 s (max 8 attempts) while waiting for terms; the maker's handler is idempotent. `src/app/trade/[id].tsx`.
- [x] T072 [BUG] Move the private conversation out of Operaciones into its own `/chat/[id]` screen; the CHAT inbox lists every open trade so a conversation can start with zero messages. `src/app/chat/[id].tsx`, `src/app/messages.tsx`, `src/app/trade/[id].tsx`.

**Checkpoint**: A take reaches the maker with the app open, a lost DM self-heals, and messages live only under CHAT.

---

## Phase 13: Visual polish - bottom tabs, left menu, contrast, keyboard

- [x] T073 [UI] Move LIBRO / OPERACIONES / CHAT into a fixed bottom bar; place the hamburger in the top-left and open the drawer from the left. `src/components/AppHeader.tsx`, `src/components/ui.tsx`.
- [x] T074 [UI] Fix dark-on-dark text in relays, chat, and seed inputs by merging the caller style instead of letting it replace the base input style; keep the keyboard from covering fields with a resize layout and keyboard-avoiding container. `src/components/ui.tsx`, `app.json`.

**Checkpoint**: Navigation sits at the bottom, the menu opens from the top-left, and every input stays legible and visible above the keyboard.

---

## Phase 14: Form keyboard handling and order-book filters

- [x] T075 [UI] Use keyboard-avoiding behavior on Android (`height`), keep extra scroll padding under forms, and pin the chat composer above the bottom bar so the growing conversation never hides the input. `src/components/ui.tsx`, `src/app/chat/[id].tsx`.
- [x] T076 [UI] Simplify the book to VENDEN / COMPRAN with VENDEN as the default, drop the currency filter, and replace "Publicar orden" with a circular + that asks whether to create a sell or buy offer. `src/app/index.tsx`, `src/app/order/new.tsx`.

**Checkpoint**: Passphrase confirmation and chat stay visible above the keyboard, and the book defaults to sell orders with a single + action.

---

## Phase 15: FAB placement, manual funding check, operation filters, timeout floor

- [x] T077 [UI] Move the circular + to the lower-right corner of the book as a floating action button. `src/app/index.tsx`, `src/components/ui.tsx`.
- [x] T078 [UI] Add COMPROBAR FONDEO for the buyer both on the trade screen and in Operaciones, so a failed poll can be retried by hand. `src/app/trade/[id].tsx`, `src/app/operations.tsx`.
- [x] T079 [UI] Hide concluded trades from the CHAT inbox and add a TODAS / ACTIVAS / COMPLETADAS / CANCELADAS filter in the top-right corner of Operaciones, defaulting to TODAS. `src/app/messages.tsx`, `src/app/operations.tsx`.
- [x] T080 [fix] Raise the minimum escrow timeout to 180 seconds after the T048 run showed that 120 seconds leaves no margin to fund and confirm the deposit. `src/constants/network.ts`, `src/lib/settings.ts`, `src/lib/trade/guards.ts`, `arkade-p2p-lite/test/settings.test.ts`.
- [x] T081 [fix] Show the funding, release, and cancel txids on the trade screen with copy buttons, so T022 txids can be captured from the app and checked in the explorer. `src/app/trade/[id].tsx`.
- [x] T082 [UI] Add app branding: 1024 px icon, Android adaptive/monochrome icon, and a dark splash screen with the gold exchange mark. `arkade-p2p-lite/assets/`, `arkade-p2p-lite/app.json`.

**Checkpoint**: New offers are created from a bottom-right FAB, the buyer can re-check funding manually, and only live conversations and filtered operations are shown.

---

## Phase 16: v0.2 - Reference exchange rates (US8)

**Goal**: Help the maker price a fixed order with a BTC/fiat reference rate,
without adding a daemon, a market-order type, or any change to the escrow.

- [x] T083 [US8] Implement the Yadio rate client, response validation, one-hour cache in the `settings` table, manual refresh, and stale-cache fallback in `arkade-p2p-lite/src/lib/rates/index.ts`.
- [x] T084 [US8] Add the reference-rate card and "CALCULAR SATS DESDE FIAT" helper to the new-order form, keeping publishing available when the rate is missing. `arkade-p2p-lite/src/app/order/new.tsx`.
- [x] T085 [US8] Add tests for parsing, conversion, fresh/expired/forced cache, stale fallback, corrupt cache, and the no-network path. `arkade-p2p-lite/test/rates.test.ts` (12 tests).
- [x] T086 [US8] Document the client-only deviation from Mostro (no `mostro-rates` event, no daemon, no premium) in `spec.md`, `plan.md`, `research.md`, and `data-model.md`.
- [x] T087 [US8] Bump the app to 0.2.0 and update the quickstart with the rate source and the fixed-price guardrail.

**Checkpoint**: A maker can see a reference rate and fill sats from fiat, and a published order still has the same fixed price, agreement, and escrow.

---

## Phase 17: v0.3 - Optional numeric reputation (US9)

**Goal**: Let the two parties of a finished trade leave one signed 1–5 rating,
with evidence and a minimal display, without pretending it replaces the escrow.

- [x] T088 [US9] Implement the rating event contract, signature/hash verification, self-rating rejection, dedupe, summary, and local rated-trade marker in `arkade-p2p-lite/src/lib/reputation/index.ts`.
- [x] T089 [US9] Add `publishRating` and `fetchRatings` to the Nostr client with a dedicated kind and tag filters. `arkade-p2p-lite/src/lib/nostr/client.ts`, `arkade-p2p-lite/src/constants/network.ts`.
- [x] T090 [US9] Show the counterparty summary (average, count, distinct counterparties, warning) and offer a one-time 1–5 rating after a terminal trade with a txid. `arkade-p2p-lite/src/app/trade/[id].tsx`.
- [x] T091 [US9] Add tests for event construction, tampering, self-rating, dedupe, summary, and the local marker. `arkade-p2p-lite/test/reputation.test.ts` (7 tests).
- [x] T092 [US9] Document the reputation threat model and mitigations in `spec.md`, `plan.md`, `research.md`, and `data-model.md`; bump to 0.3.0.
- [x] T093 [US9] Explain rates and reputation, including the "not a guarantee" warning, in Acerca de. `arkade-p2p-lite/src/app/about.tsx`.

**Checkpoint**: Each party can rate the other once, the aggregate appears on the trade screen, tampered events are ignored, and no escrow or trade state changes.

---

## Phase 18: v0.4 spike - Arbitration with a known panel

**Goal**: Prove that a disputed escrow can be resolved by any one of several
known arbiters, without an asset registry, a daemon, or a central service, and
without giving the arbiter a refund branch.

- [x] T094 [spike] Write the candidate contracts: 1-of-3 and 1-of-5 with one branch per arbiter, plus the `pubkey[3]` and threshold-multisig variants for comparison. `arkade-p2p-lite/contracts/spike/*.ark`.
- [x] T095 [spike] Add a compile matrix that fails on unexpected outcomes and writes the committed program/meta artifacts. `arkade-p2p-lite/scripts/compile-spike.mjs`.
- [x] T096 [spike] Add a stateless mutinynet runner with `address`, `balance`, `status`, `fund`, `complete`, `resolve`, and `cancel`. `arkade-p2p-lite/scripts/spike-arbiter.mjs`.
- [x] T097 [spike] Guard the artifacts and document the compile findings (separate branches; `checkMultisig` needs one signature per key). `arkade-p2p-lite/test/arbiter-spike.test.ts`.
- [x] T098 [spike] Validate on mutinynet that a single arbiter signature resolves the escrow and pays the buyer. Funding `5a7528cb…68126`, resolve `e1ab51fb…317a`, 2026-12-07.
- [x] T099 [spike] Record the decision, the rejected "Asset as Contract ID" design, the threat model, and the replay caveat in `research.md` (D17).
- [x] T100 [spike] Validate `cancel` on the new program (past timeout returns the sats to the seller) and record the txid. `0d331225…b7ed` → `3d84b31b…066d`, 2026-12-07.
- [x] T101 [spike] Show the Arkade public key and its short fingerprint on the account screen, and document the arbiter identity model. `arkade-p2p-lite/src/app/account.tsx`, `src/lib/identity/format.ts`, D18.
- [ ] T102 [spike] Measure the address size and the resolution cost for 3 and 5 branches.
- [ ] T103 [v0.4] Add arbiter mode (dispute inbox gated by the curated list) and publish the attestation from the account screen. Prerequisite for T106/T108: the three demo arbiters need a real attestation before the list can point at them.

**Checkpoint**: One arbiter of the panel can release a funded escrow on mutinynet, the seller can still recover after the timeout, and the compile matrix is stable.

---

## Phase 19: v0.4 - Mandatory arbitration with a known panel (US10)

**Goal**: Every order names three known arbiters; any one can release a funded
escrow to the buyer, while the seller keeps the timeout refund. No daemon and no
project backend.

- [x] T104 [US10] Add the three `resolve` branches to `contracts/escrow.ark`, bind the resolve digest to trade id, party keys, and sats, recompile, and bump `programHash`/`runtimeProgramHash`. Add program tests for the new functions. `resolve1..3`, `programHash a210f6b8…751f`.
- [x] T105 [US10] Add the panel and resolve fields to the escrow agreement and its canonical form, with guards so both peers reject a mismatched panel. Version 2, migration 003, demo panel until T107.
- [ ] T106 [US10] Implement the arbiter attestation build/parse/verify module and its tests (wrong `d`, wrong key, wrong network, bad signature, future `since`). `arkade-p2p-lite/src/lib/arbiters/attestation.ts`.
- [ ] T107 [US10] Implement the signed-list fetch, verification, monotonic version, cache, and embedded fallback. `arkade-p2p-lite/src/lib/arbiters/list.ts`.
- [ ] T108 [US10] Publish the three `["arbiter", npub, arkadePubkey]` tags in orders and verify them before take; refuse out-of-list, duplicated, or unattested members. `src/lib/orders`, `src/app/take`, `src/lib/trade`.
- [ ] T109 [US10] Implement the dispute envelope and NIP-17 delivery to each arbiter, plus the `dispute_resolved` notification. `arkade-p2p-lite/src/lib/dispute/index.ts`, `src/lib/nostr/client.ts`.
- [ ] T110 [US10] Add arbiter mode: gate it by list membership, verify on the operator that the escrow is funded, and show the queue ordered by remaining time. `arkade-p2p-lite/src/app/arbiter.tsx`.
- [ ] T111 [US10] Add the two-tab dispute UI to the trade screen, with per-party threads and the resolve action for arbiters. `arkade-p2p-lite/src/app/trade/[id].tsx`.
- [ ] T112 [US10] Add the timeout countdown, the "open the dispute with margin" warning, and the seller-funded asymmetry notice. `src/app/trade/[id].tsx`, `src/app/about.tsx`.
- [ ] T113 [US10] Validate on mutinynet with three devices: resolve by each single member, second resolution finds no output, and a no-response dispute ends in `cancel`. Record txids.
- [ ] T114 [US10] Update `spec.md`, `plan.md`, `research.md`, `data-model.md`, `quickstart.md`, `README.md`, and bump to 0.4.0.

**Checkpoint**: A buyer can open a dispute and any one panel member can resolve it, while an unresponsive panel still lets the seller cancel after the timeout.

---

## Dependencies and Execution Order

- Phase 1 must complete before Phase 2.
- Phase 2 must complete before any user story.
- Phase 3 must complete before US2, US3, and US4. US1 may start after Phase 2.
- US2 depends on US1 for a published order fixture.
- US3 depends on US2 for the escrow agreement.
- US4 depends on US3 for a funded escrow.
- US5 can start after Phase 2 and should be completed before the final E2E run.
- Phase 9 runs after the targeted stories pass.

## Parallel Opportunities

- T003, T004, T005 can run in parallel.
- T012, T013, T014, T015, T016, T017, T020 can run in parallel.
- T024 and T025 can run in parallel after Phase 2.
- T037 and T038 can run in parallel.
- T044 and T045 can run in parallel.
- T054, T055, T056, T057, T058 can run in parallel.

## Implementation Strategy

**MVP first**: Complete Phase 1, Phase 2, Phase 3, US1, and US2. At that point
the app can create a wallet, publish an order, take it, and derive the same
escrow address. That is the smallest demonstrable teaching slice.

**Then**: US3 (fund and release), US4 (cancel), US5 (recovery), and Phase 9.

**Validation**: Each checkpoint requires the unit tests plus the manual
mutinynet step described in that story.
