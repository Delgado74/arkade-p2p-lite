# Feature Specification: Android P2P Fiat Client with Arkade Escrow

**Feature Branch**: `001-android-p2p-fiat-client`

**Created**: 2026-11-30

**Status**: Draft

**Input**: User description: "Create a very simple client-only Android APK to
teach and serve as a base for future P2P implementations using Arkade for
buying and selling sats with fiat. Real Android APK built entirely by GitHub
Actions, no local dependency installation. No arbiter in v0.1. Currencies: CUP,
USD, EUR. Payment method is free text defined by the maker as a preference.
Shortest practical timeout for testing. Mutinynet only."

## Terminology

- **Operator**: the Arkade co-signing service, formerly called ASP. There is one
  operator per network.
- **Release authority**: the party allowed to sign the escrow's release
  attestation. In v1 this is the sats seller, not an independent arbiter.
- **Timeout**: the absolute Unix timestamp after which the seller can cancel the
  escrow and recover the sats.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Create an identity and publish an order (Priority: P1)

A user opens the app for the first time, creates or imports a wallet, backs it
up, and publishes a fixed-price buy or sell order for sats against fiat. The
order states the amount in sats, the fiat amount, the currency, the maker's
preferred payment method as free text, and an expiry.

**Why this priority**: Without an identity and a discoverable order there is no
market to teach. This is the smallest slice that produces visible value.

**Independent Test**: Install the APK on one device, create a wallet, publish a
sell order, and confirm that another client (or a relay query) can see the
order with the same terms.

**Acceptance Scenarios**:

1. **Given** a fresh install, **When** the user creates a wallet, **Then** the
   app shows the wallet address and requires the user to confirm an encrypted
   backup before publishing.
2. **Given** a funded identity, **When** the user publishes a sell order for
   `10,000` sats at `100` CUP with payment method "transferencia", **Then** the
   order appears in the local book and in a relay query with those exact terms.
3. **Given** an order with an unsupported currency or a missing payment method,
   **When** the user submits it, **Then** the app rejects it with a clear
   message and does not publish.

---

### User Story 2 - Take an order and derive the escrow (Priority: P2)

A second user sees an order, takes it, and both peers agree on the exact trade
terms. Both clients derive the same escrow agreement and show the same escrow
address before any funds move.

**Why this priority**: The escrow derivation is the core safety property. If the
two peers derive different addresses, the trade must not proceed.

**Independent Test**: Two devices load the same order, take it, and compare the
escrow address and parameters. A mismatch blocks funding.

**Acceptance Scenarios**:

1. **Given** an open order, **When** a taker accepts it, **Then** both clients
   compute the same trade identifier, amount, currency, payment method, exact
   timeout timestamp, payout scripts, and escrow parameters.
2. **Given** both clients derive the escrow, **When** the addresses differ,
   **Then** the app blocks funding and shows the mismatch.
3. **Given** an order that was already taken or expired, **When** a user tries
   to take it, **Then** the app rejects the take and refreshes the book.

---

### User Story 3 - Fund the escrow and release after fiat payment (Priority: P3)

The sats seller funds the escrow. Both peers see the escrow as funded. The fiat
buyer pays fiat outside the app, notifies the seller, and the seller releases
the sats to the buyer.

**Why this priority**: This is the happy path that demonstrates the value of
the escrow and the end-to-end trade.

**Independent Test**: On mutinynet, fund the escrow from one device, mark fiat
as sent from the other, release, and verify the buyer receives the sats.

**Acceptance Scenarios**:

1. **Given** an agreed escrow, **When** the seller funds it, **Then** both
   clients detect the funded output and mark the trade as funded.
2. **Given** a funded escrow, **When** the buyer marks "fiat sent", **Then** the
   seller sees the notification and the trade state.
3. **Given** a funded escrow and a confirmed fiat payment, **When** the seller
   signs the release attestation, **Then** the covenant pays the buyer and the
   operator's emulator settles the spend.
4. **Given** a funding transaction that does not match the agreed amount or
   escrow address, **When** the client verifies it, **Then** the trade is not
   marked as funded.

---

### User Story 4 - Refund after the timeout (Priority: P4)

If the seller does not release before the timeout, the seller can recover the
escrowed sats by cancelling the escrow. The app shows the deadline and enables
the cancel action only at or after the timeout.

**Why this priority**: The refund path is the seller's safety net and completes
the escrow lifecycle for the teaching prototype.

**Independent Test**: Fund an escrow, wait for the configured timeout on
mutinynet, execute the cancel, and verify the seller receives the sats.

**Acceptance Scenarios**:

1. **Given** a funded escrow before the timeout, **When** the seller opens the
   trade, **Then** the cancel action is disabled and the remaining time is
   shown.
2. **Given** a funded escrow at or after the timeout, **When** the seller signs
   the cancel, **Then** the covenant pays the seller and the operator's
   emulator settles the spend.
3. **Given** a released trade, **When** the seller opens the trade, **Then** the
   cancel action is no longer available.

---

### User Story 5 - Recover an active trade after restart (Priority: P5)

A user closes the app or the process is killed during a trade. On reopening,
the app restores the trade, its messages, and its escrow state from local
storage and reconciles with relays and the operator.

**Why this priority**: A P2P trade lasts longer than a single app session. Even
a teaching client must not lose the trade because the screen was closed.

**Independent Test**: Start a trade, kill the app, reopen it, and confirm the
trade state and escrow address are intact.

**Acceptance Scenarios**:

1. **Given** a funded trade, **When** the app is killed and reopened, **Then**
   the trade still appears as funded with the same escrow address.
2. **Given** a trade where a relay event arrived while the app was closed,
   **When** the app reconnects, **Then** the event is applied once and does not
   duplicate messages or transitions.
3. **Given** a trade that reached a terminal state, **When** the app restarts,
   **Then** the terminal state is not applied a second time.

### User Story 8 - Reference exchange rates (Priority: P8, v0.2)

The maker wants to see a reference BTC/fiat rate so that pricing a fixed order
in sats is easier, without turning the order into a market-priced order.

**Why this priority**: It reduces pricing mistakes and teaches how P2P apps
quote fiat, but it does not change the escrow, the agreement, or the protocol.

**Independent Test**: With the network available, open the new order form,
confirm that "1 BTC = X CUR" appears, press CALCULAR SATS DESDE FIAT, and verify
that the sats field is filled and can be published. Repeat with the network
blocked and confirm the form still publishes at a fixed price.

**Acceptance Scenarios**:

1. **Given** an unlocked app, **When** the maker selects a currency in the new
   order form, **Then** the app shows the reference rate and when it was
   fetched, with a manual refresh action.
2. **Given** a fiat amount and an available rate, **When** the maker asks to
   calculate sats, **Then** the sats field is filled with the rounded
   conversion and normal order validation still applies.
3. **Given** no connectivity and no cached rate, **When** the maker publishes,
   **Then** the app shows the rate as unavailable but does not block a
   fixed-price order.
4. **Given** a published order, **Then** the rate is not part of the order or
   the escrow agreement, and the price does not change with the market.

### User Story 9 - Optional numeric reputation (Priority: P9, v0.3)

Both parties of a finished trade can leave a single 1–5 rating for the other
side, so future peers see a small, verifiable track record without a central
server.

**Why this priority**: It adds a useful social signal to a client-only market,
but it must not be confused with an escrow guarantee.

**Independent Test**: Complete a trade on two devices, rate the counterparty on
each side, reopen the trade, and confirm the aggregate shows the average,
number of ratings, and number of distinct counterparties. Reinstall and restore
the same seed, then confirm the ratings are fetched again from relays.

**Acceptance Scenarios**:

1. **Given** a terminal trade with an escrow txid, **When** a party opens the
   trade, **Then** the app offers an optional 1–5 rating and sends it only after
   confirmation.
2. **Given** two ratings for a pubkey, **Then** the app shows the average, the
   count, and the number of distinct counterparties, never only a star score.
3. **Given** a tampered, self-authored, duplicate, or malformed rating event,
   **Then** the app ignores it.
4. **Given** a trade without a txid (cancelled before funding), **Then** the app
   does not offer a rating.
5. **Then** the rating never changes the order, the agreement, the escrow, or a
   trade state, and the UI warns that it is not a guarantee.

---

### User Story 10 - Dispute resolved by one of three known arbiters (Priority: P10, v0.4)

A buyer who has paid fiat and is not released can open a private dispute. Any
one of three known community arbiters can then release the escrow to the buyer.
The seller keeps the timeout refund, so the panel is an added recourse for the
buyer, not a replacement for the covenant.

**Why this priority**: It is the first mechanism that protects a paying buyer
when the seller does not cooperate, without a project backend or a daemon.

**Independent Test**: On mutinynet, publish an order whose panel has three
valid attestations, take and fund it, open a dispute from the buyer device, and
resolve from a single arbiter device. Confirm the buyer receives the sats and
the escrow is empty. Then repeat with no arbiter response and confirm the seller
can cancel after the timeout.

**Acceptance Scenarios**:

1. **Given** an order, **When** the taker reviews it, **Then** the app shows the
   three arbiters and refuses to take the order unless every attestation verifies
   and every member belongs to the curated list.
2. **Given** a funded trade where the buyer paid fiat, **When** the buyer opens
   a dispute, **Then** the app sends a private NIP-17 message to each arbiter and
   shows a separate "Disputa" thread with each party.
3. **Given** a funded escrow and a valid dispute, **When** any one arbiter
   resolves, **Then** the buyer receives the sats and the escrow is left empty;
   the other arbiters cannot spend it again.
4. **Given** a dispute with no arbiter response, **When** the timeout passes,
   **Then** the seller can cancel and the buyer sees the countdown and an
   explicit warning before paying fiat.
5. **Given** an arbiter device, **When** it opens the dispute inbox, **Then** it
   sees disputes ordered by remaining time and checks that the escrow is funded
   before accepting.
6. **Given** a tampered attestation, a member outside the list, or a panel that
   differs from the agreement, **Then** the app refuses the order or the trade.
7. **Then** no dispute message or attachment changes the escrow; only `resolve`,
   `complete`, or `cancel` move sats.

---

### Edge Cases

- Both peers derive different escrow addresses from the same trade terms.
- The seller funds a different amount than the agreed amount.
- The order is taken twice or expires between discovery and take.
- The maker goes offline after the taker sends `take`; the taker must see a
  waiting state and must not fund anything.
- Two takers race for the same order; only the first accepted take proceeds, and
  the maker's `in-progress` status update makes the order disappear from the
  book.
- The app is closed before funding, before release, or before cancel.
- The operator or a relay is unavailable; the app must retry and recover
  without losing state.
- A malicious peer sends malformed order data, an oversized payment method, or
  an unsupported currency.
- A peer replays an old DM or order event.
- The device clock is skewed relative to the timeout; the agreement pins the
  exact Unix timestamp, and the app shows the operator's time when available.
- The user loses the device before backing up the wallet.
- The app is built or configured for mainnet by mistake.
- The timeout is reached while the app is offline.
- After the timeout, both release and cancel are valid spends; the first valid
  spend accepted by the operator's emulator wins. The app MUST warn the buyer
  and the seller about this race.
- The buyer pays fiat but the seller does not release before the timeout. In v1
  there is no arbiter, so the buyer's only protections are the short timeout,
  the seller's incentive, and the warning shown before paying.
- A panel member is offline or unresponsive; any other member can resolve, and
  if none answers the seller's `cancel` wins at the timeout.
- Two arbiters resolve at the same time; both branches pay the same buyer, and
  the second spend finds no output.
- The arbiter resolves while the seller is cancelling at the timeout; the first
  spend accepted by the operator wins and the app must show that race.
- The curated list is unavailable or stale; the app falls back to the last good
  list or the embedded one, and an order is still verified from its own
  attestations.
- An order carries a panel key without a valid attestation, duplicated members,
  or fewer than three members; the taker must refuse it.
- A dispute attachment is oversized or the Blossom upload fails; the app asks
  the user to send text instead and never links to a third-party host.
- An arbiter key is compromised or rotated; open escrows keep their panel until
  they end, and new orders use the updated list.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The app MUST create a new BIP39 wallet or import an existing
  mnemonic, derive a Nostr identity and an Arkade identity, and store secrets
  only in Android secure storage.
- **FR-002**: The app MUST require the user to confirm an encrypted backup
  before publishing or funding a trade.
- **FR-003**: The app MUST publish fixed-price buy and sell orders as Nostr
  NIP-69 kind `38383` events using the standard tags `d`, `k`, `f`, `s`, `amt`,
  `fa`, `pm`, `expires_at`, `expiration`, `network`, `y`, and `z`. The default
  expiry MUST be configurable and MUST be validated before publishing.
- **FR-004**: The app MUST accept only `CUP`, `USD`, and `EUR` as currencies.
- **FR-005**: The payment method MUST be free text defined by the maker, used
  only to communicate a preference, and MUST be bounded in length and
  sanitized before display.
- **FR-006**: The app MUST discover, parse, and validate orders from relays
  before showing them.
- **FR-007**: The app MUST reject expired orders and orders whose status is not
  `pending`. When the maker accepts a take, it MUST publish a replacement
  NIP-69 event with the same `d` tag and `s=in-progress`; when the trade ends it
  MUST publish `s=success` or `s=canceled`. The app MUST treat these status
  updates as authoritative.
- **FR-008**: When a taker accepts an order, both peers MUST derive the same
  trade terms and the same escrow agreement, including an explicit escrow
  version and the hash of the compiled contract program.
- **FR-009**: The escrow MUST be a versioned Arkade covenant with exactly three
  spending paths: `complete` (release authority pays the buyer), `cancel`
  (after the timeout, pays the seller), and `unilateral` (emergency exit by the
  buyer and seller after the operator's exit delay). Version 1 MUST NOT contain
  an independent arbiter path; the release authority is the sats seller.
- **FR-010**: The escrow contract MUST be compiled from a versioned `.ark`
  source at build time, and the app MUST consume the resulting program
  directly; no contract compiler runs on the device.
- **FR-011**: Both peers MUST derive and display the escrow address and MUST
  block funding when the addresses or the program hashes differ.
- **FR-012**: The sats seller MUST be able to fund the escrow from the app
  wallet.
- **FR-013**: Both peers MUST independently verify the funded output and MUST
  NOT mark a trade as funded when the amount or escrow address does not match.
- **FR-014**: The fiat buyer MUST be able to mark fiat as sent, and the seller
  MUST receive that notification as a NIP-17 DM. The notification is not a
  signature and does not move funds.
- **FR-015**: The sats seller MUST be able to release the escrow by signing the
  trade-specific release attestation; the covenant MUST pay the buyer and the
  operator's emulator MUST settle the spend.
- **FR-016**: The sats seller MUST be able to cancel the escrow only at or after
  the exact timeout timestamp, and the covenant MUST pay the seller.
- **FR-017**: The app MUST persist orders, trades, messages, escrow parameters,
  and read state in an encrypted local database with versioned migrations.
- **FR-018**: The app MUST reconcile local state with relays and the operator on
  startup and MUST apply events idempotently.
- **FR-019**: The app MUST prevent duplicate terminal transitions and duplicate
  message rendering after replay.
- **FR-020**: The app MUST support a configurable timeout in seconds, defaulted
  to 30 minutes for the educational build, with a minimum of 180 seconds so the
  funder can confirm the deposit before the timeout.
- **FR-021**: The app MUST be restricted to mutinynet for this version and MUST
  disable mainnet by configuration and by a visible guard.
- **FR-022**: The app MUST log no mnemonics, private keys, full addresses,
  decrypted private payloads, or complete signed transactions.
- **FR-023**: The app MUST show a clear educational warning that this is a
  testnet prototype, not production software, that fiat payment happens outside
  the app, and that there is no arbiter in v1.
- **FR-024**: The app MUST be buildable as an Android APK entirely by a GitHub
  Actions workflow, using locked dependency installation and uploading the APK
  as an artifact.
- **FR-025**: The app MUST NOT require Node, Java, Android SDK, or Gradle to be
  installed on a developer machine to produce a testable APK.
- **FR-026**: The app MUST provide a settings view for relays, default
  currency, timeout, order expiry, and the optional screen lock. Operator,
  indexer, emulator, and Esplora endpoints, the program hash, and the network
  are shown read-only with mutinynet as the only enabled network.
- **FR-027**: The app MUST handle a missing or unreachable operator or relay by
  showing a recoverable error and retrying, without losing persisted state.
- **FR-028**: The screen lock MUST be optional and off by default. When
  enabled, the app MUST lock after 10 minutes in the background and clear the
  decrypted mnemonic and signing key material from memory on lock.
- **FR-029**: The app MUST run no remote code, load no remote web content, and
  use no WebView for screens that handle keys or trade actions.
- **FR-030**: The app MUST fetch BTC/fiat reference rates over HTTPS from Yadio,
  cache them locally for at most one hour, and offer a manual refresh.
- **FR-031**: The app MUST show the reference rate and its fetch time, and MUST
  let the maker convert a fiat amount to sats as a form helper.
- **FR-032**: The app MUST NOT block publishing, taking, funding, or releasing
  when the reference rate is unavailable, and MUST NOT include the rate in the
  order, agreement, or escrow.
- **FR-033**: The app MUST treat the rate as informational only. Market-rate
  orders, premiums, a pricing daemon, and trusted Nostr rate events are out of
  scope for this client-only version.
- **FR-034**: The app MUST validate rate responses, ignore non-positive or
  malformed values, and surface a friendly error when no usable rate exists.
- **FR-035**: The app MUST allow each party of a terminal trade with an escrow
  txid to publish at most one optional 1–5 rating for the counterparty.
- **FR-036**: Ratings MUST be Nostr events of a dedicated kind, addressable by
  trade id, tagged with the ratee and evidence txid. The app MUST reject
  self-ratings, events not signed by the rater, events whose id does not match
  their content, wrong kinds, missing tags, and values outside 1–5.
- **FR-037**: The app MUST deduplicate ratings by rater and trade, keep the
  newest, and display the average, the total, and the number of distinct
  counterparties.
- **FR-038**: Ratings MUST contain no free text, amounts, payment method, or
  personal data. The local database only remembers which trades this device
  already rated.
- **FR-039**: Reputation MUST be informational: it MUST NOT alter orders,
  agreements, escrow parameters, trade states, or funding decisions.

### Functional Requirements - Arbitration (v0.4)

- **FR-040**: Every published order MUST carry exactly three arbiters as
  `["arbiter", pubkeyHex, arkadePubkey]` tags, and the escrow agreement MUST pin
  the same three keys in a canonical order.
- **FR-041**: Before taking an order, the client MUST verify each arbiter's
  attestation (kind, `d`, `t`, `n`, signature, event id, and key equality) and
  MUST refuse the order when any member is outside the curated list, duplicated,
  or missing a valid attestation.
- **FR-042**: The escrow contract MUST expose one resolve branch per arbiter,
  all paying the buyer, and the resolve message MUST be bound to the trade id,
  both Arkade party keys, and the amount. The seller MUST retain `cancel` after
  the timeout.
- **FR-043**: The app MUST fetch the signed arbiter list from Nostr, verify the
  maintainer signature, reject a lower version than the cached one, keep the
  last good list, and fall back to an embedded list when no network is
  available.
- **FR-044**: The app MUST let the buyer open a private dispute with a typed
  NIP-17 message to each of the three arbiters, and MUST NOT publish any public
  dispute event.
- **FR-045**: The app MUST expose an arbiter mode only for npubs on the curated
  list, MUST verify on the operator that the escrow is funded before accepting
  a dispute, and MUST order the dispute queue by remaining time.
- **FR-046**: Dispute attachments MUST use NIP-17 file messages with an
  encrypted blob, MUST be capped in size, and MUST NOT fall back to a
  third-party link when the upload fails.
- **FR-047**: The trade screen MUST show the timeout countdown and warn the
  buyer to open a dispute with margin. No dispute message, rating, or
  attachment MAY change the escrow; only `resolve`, `complete`, or `cancel`
  move sats.
- **FR-048**: The app MUST state that the escrow is seller-funded, that the
  arbiter can release before the timeout, and that a buyer who paid fiat
  depends on at least one arbiter answering or on the seller not cancelling.

### Key Entities

- **Wallet Identity**: The user's mnemonic-backed identity; owns the Nostr
  public key and the Arkade public key; secrets stay in secure storage and in
  memory only while unlocked.
- **Order**: A public offer to buy or sell sats for fiat; includes side, sats,
  fiat amount, currency, payment method text, maker, expiry, and status.
- **Trade**: The agreement between a maker and a taker; includes trade id,
  order id, sats seller, fiat buyer, sats, fiat, currency, payment method,
  status, and timestamps.
- **Escrow Agreement**: The versioned parameters both peers derive; includes
  contract program hash, buyer and seller Arkade keys, payout scripts, release
  authority key, amount, timeout, network, operator endpoints, operator keys,
  and exit delay.
- **Message**: A trade-scoped encrypted NIP-17 DM; includes event id, trade id,
  author, content, and timestamp.
- **Arbiter Panel**: The three arbiters of an order; each entry binds a Nostr
  npub to an Arkade pubkey; carried in the order and in the agreement.
- **Arbiter Attestation**: A Nostr event signed by an arbiter that binds its
  npub to its Arkade pubkey; addressable per key so rotation keeps history.
- **Curated List**: A maintainer-signed Nostr event that names the community
  arbiters, versioned and cached with a monotonic version.
- **Dispute**: A private, trade-scoped conversation opened by the buyer with the
  panel; includes reason, evidence, deadline, and the arbiter who resolved it.
- **Settings**: Relays, operator and emulator endpoints, network, currency
  defaults, timeout, order expiry, and application preferences.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Two devices complete a full trade on mutinynet (publish, take,
  derive, fund, mark fiat sent, release) in under 10 minutes of active use.
- **SC-002**: In 100% of successful derivations, both peers display the same
  escrow address and the same escrow parameters, including the program hash.
- **SC-003**: A funded escrow can be cancelled after the configured timeout
  without manual database edits.
- **SC-004**: Killing and reopening the app preserves the trade state and the
  escrow address in 100% of tested restarts.
- **SC-005**: The GitHub Actions workflow produces an installable, signed
  `arm64-v8a` release APK artifact on every successful push to the main
  branch.
- **SC-006**: A secrets scan of logs and build artifacts finds no mnemonic,
  private key, or complete signed transaction.
- **SC-007**: Mainnet is disabled in the shipped educational build, verified by
  a guard test.
- **SC-008**: The escrow program compiled in CI is byte-identical to the
  committed program, and the app refuses to start a trade when the hash does
  not match.
- **SC-009**: A two-device trade can be completed without either peer sending a
  raw transaction or a partial signature over a channel other than Nostr.
- **SC-010**: The reference-rate helper never changes the escrow address,
  program hash, agreement, or published price, and publishing still works with
  the network blocked and no cached rate.
- **SC-011**: A rating published by one party is visible to another device after
  restoring the same seed, while tampered and self-authored ratings are
  ignored, and no rating changes the escrow or trade state.
- **SC-012**: On mutinynet, any one of the three panel members resolves a funded
  escrow and the buyer receives the sats, while a second resolution finds no
  spendable output.
- **SC-013**: A taker refuses 100% of orders whose panel is not in the curated
  list or whose attestation does not verify, and accepts a correctly attested
  panel without any server besides the relays and the operator.

## Assumptions

- The target is an installable Android APK built with Expo and React Native, not
  a PWA and not a WebView wrapper.
- Android 8.0 (API 26) or newer is the minimum supported version.
- The app uses `@arkade-os/sdk` 0.5.15, Expo 58, React Native 0.88.1, and Node
  22. The SDK is one patch newer than the reference project because 0.5.13
  cannot consume compiler 0.1.1 output.
- The Arkade SDK supports mutinynet and the covenant compiler needed for the
  escrow.
- `@arkade-os/compiler` 0.1.x compiles the escrow `.ark` source in Node 22. The
  compiled program is committed and verified in CI; the compiler is not
  bundled into the APK.
- A public mutinynet operator, emulator, and at least one Nostr relay are
  available; the exact endpoints are configuration, not hardcoded business
  logic.
- Fiat payment happens entirely outside the app and is verified manually by the
  seller.
- No bonds, no community fee, and no range orders in this version.
- v0.2 adds an informational BTC/fiat reference rate (Yadio plus a local
  one-hour cache) for pricing help only. There is no daemon, no premium, no
  market-rate order type, and no Nostr rate event signed by a trusted instance
  in this client-only build; orders remain fixed-price.
- v0.3 adds optional numeric reputation as signed Nostr events. It is a social
  signal, not a guarantee: identities are free, relays can differ, and the
  escrow remains the only enforcement mechanism.
- v0.4 makes arbitration mandatory: every order names three known arbiters and
  any one of them can release the escrow to the buyer. The panel is discovered
  from a maintainer-signed Nostr list but is pinned in the order and the
  agreement, so it does not depend on the list at take time. The escrow stays
  seller-funded, so the seller's protection remains the timeout `cancel` and the
  arbiter's power is over funds the seller already locked.
- The timeout is a configurable absolute Unix timestamp; the default is 30
  minutes for the educational build. The app validates the minimum accepted by
  the operator.
- The buyer accepts that, without an arbiter, the seller can cancel after the
  timeout. The app warns the buyer before fiat payment and shows the deadline.
- The mnemonic is decrypted into the React Native JavaScript runtime while the
  app is unlocked. There is no DOM and no WebView, so classic XSS does not
  apply, but a compromised JS runtime remains a residual risk. Mitigations are
  an encrypted vault, a passphrase, optional biometrics, no remote code, no
  dynamic updates, no secret logging, and automatic locking.
- GitHub Actions has access to the Android SDK and can run the full build; no
  local dependency installation is required.
- This is an educational prototype and is explicitly not production-ready.
