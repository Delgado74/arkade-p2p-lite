# Requirements Quality Checklist: Android P2P Fiat Client with Arkade Escrow

**Purpose**: Review whether the feature specification is complete, unambiguous,
testable, and ready for planning.
**Created**: 2026-11-30
**Feature**: [spec.md](../spec.md)

**Note**: This checklist validates requirements quality, not implementation.
Mark an item `[x]` only when the reviewer confirms the criterion is satisfied.

## Scope and Boundaries

- [ ] CHK001 The spec states that the product is an educational testnet
  prototype and not production software.
- [ ] CHK002 The spec explicitly excludes the independent arbiter, bonds,
  community fees, market-rate oracles, reputation, and range orders from v0.1.
- [ ] CHK003 The spec defines the only supported network (mutinynet) and the
  behavior when mainnet is selected.
- [ ] CHK004 The spec distinguishes the maker/taker roles from the economic
  sats-seller/fiat-buyer roles.
- [ ] CHK005 The spec states that the sats seller is the release authority and
  that this is not an independent arbiter.
- [ ] CHK006 The spec warns that, without an arbiter, the buyer relies on the
  seller releasing before the timeout.

## User Journeys

- [ ] CHK007 Every user story has at least one acceptance scenario in
  Given/When/Then form.
- [ ] CHK008 Each user story is independently testable with the stated setup.
- [ ] CHK009 The happy path (publish, take, derive, fund, mark fiat sent,
  release) is fully described.
- [ ] CHK010 The cancel path, including the timeout gate, is fully described.
- [ ] CHK011 The restart-recovery path is described for each trade state.

## Data and Validation

- [ ] CHK012 The supported currencies are explicitly enumerated.
- [ ] CHK013 The payment method is defined as free text, with length and
  sanitization requirements.
- [ ] CHK014 Order expiry has a default and a validation rule.
- [ ] CHK015 The escrow version is explicit, the contract program hash is part
  of the agreement, and the v1 path set is stated.
- [ ] CHK016 The spec defines what happens when two peers derive different
  escrow addresses or hashes.
- [ ] CHK017 The spec defines what happens when the funded amount does not
  match the agreed amount.
- [ ] CHK018 The spec defines duplicate-take and expired-order behavior.
- [ ] CHK019 The spec defines the timeout as an absolute Unix timestamp, not a
  block count, and gives a default and a range.
- [ ] CHK020 The spec defines the minimum trade amount.

- [ ] CHK044 The spec defines the order status lifecycle
  (`pending` -> `in-progress` -> `success`/`canceled`/`expired`) and the
  maker's obligation to publish status updates.

## Escrow and Custody

- [ ] CHK021 The spec states that funds live in an Arkade covenant output, not
  in either peer's external wallet.
- [ ] CHK022 The spec states where secrets are stored and that they never leave
  the user's device.
- [ ] CHK023 The spec requires an encrypted backup before publishing or
  funding.
- [ ] CHK024 The spec forbids logging mnemonics, keys, full addresses, private
  payloads, and complete signed transactions.
- [ ] CHK025 The spec defines the seller's release responsibility and states
  that the buyer does not sign and need not be online.
- [ ] CHK026 The spec defines the operator/emulator trust boundary and the fact
  that neither can move funds outside the covenant destinations.
- [ ] CHK027 The spec states that the mnemonic is decrypted into the React
  Native JS runtime while unlocked and lists the mitigations.

## Build and Operations

- [ ] CHK028 The spec requires the APK to be built entirely by GitHub Actions
  with locked dependency installation.
- [ ] CHK029 The spec requires the APK to be uploaded as a workflow artifact.
- [ ] CHK030 The spec requires no local Node, Java, Android SDK, or Gradle
  installation to produce a testable APK.
- [ ] CHK031 The spec defines behavior when a relay, the operator, or the
  emulator is unreachable.
- [ ] CHK032 The spec requires the escrow contract to be compiled at build time
  and the program hash to be verified in CI.
- [ ] CHK033 The spec states that the app uses no WebView and no remote code.

## Measurability

- [ ] CHK034 Success criteria are measurable and technology-agnostic.
- [ ] CHK035 The spec defines a measurable end-to-end trade duration.
- [ ] CHK036 The spec defines a measurable recovery criterion for app restarts.
- [ ] CHK037 The spec defines a measurable mainnet-disabled check.
- [ ] CHK038 The spec defines a measurable program-hash check.

## Open Gaps

- [ ] CHK039 The exact timeout default and range are specified, or explicitly
  deferred to the spike with an owner.
- [ ] CHK040 The default order expiry duration is specified.
- [ ] CHK041 The mutinynet operator, emulator, and relay configuration
  mechanism is specified.
- [ ] CHK042 The native UI stack decision (Expo/React Native, no WebView) is
  recorded with its residual risk.
- [ ] CHK043 The minimum trade amount is specified or explicitly excluded.

## Notes

- Items left unchecked require clarification, correction, or reviewer
  evaluation before implementation.
- `/speckit.implement` treats unchecked items as a gate and must not change
  markers.
