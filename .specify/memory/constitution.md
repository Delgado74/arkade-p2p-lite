<!--
Sync Impact Report
- Version change: 3.0.0 -> 3.0.1
- Modified principles:
  - I. Non-Custodial Escrow: terminology only. The agreement identity is the
    hash of the committed compiled contract program, not of a compiler artifact
    blob. No custody boundary, spend path, or rejection rule changes.
  - V. Durable State and Recovery: no change.
- Added sections: none
- Removed sections: none
- Follow-up TODOs:
  - Validate the covenant on mutinynet with the escrow spike before
    implementation.
  - If the covenant is rejected, revert to the raw multisig profile and amend
    Principle I back before writing trade code.
- Notes: PATCH clarification. Phase 1 verified that `@arkade-os/sdk` 0.5.15
  consumes the compiled `Program` JSON directly and that the SDK does not
  export `programFromArtifact` at runtime. The constitution now names the
  program hash as the agreement identity. Version 3.0.0 remains the MAJOR
  amendment that adopted the Arkade fixed-party covenant: the sats seller is the
  release authority and the timeout is the refund gate in the no-arbiter v0.1
  profile. An independent arbiter can still be added as a new escrow version
  without changing the custody boundary.
-->

# Arkade P2P Constitution

## Core Principles

### I. Non-Custodial Escrow (NON-NEGOTIABLE)

Escrowed funds MUST live in an Arkade contract output (a compiled `VtxoScript`
or equivalent Arkade covenant); no server, operator, daemon, or coordinator may
hold, move, or custody user funds centrally. Every escrow version MUST pin its
payout destinations in the contract and MUST declare its spending paths
explicitly.

A release path MUST pay the buyer and MUST require the release authority's
signature. A refund path MUST pay the seller and MUST require a mandatory
timeout. In the no-arbiter profile, the release authority is the sats seller and
there is no independent arbiter path. When an escrow version includes an
`arbiter:<solver>` path, that path MUST require the selected solver and the
operator. A version without an arbiter path MUST be explicitly declared and MUST
still enforce the release, refund, and unilateral-exit behavior it defines.

A new escrow agreement MUST be rejected before funding or spending when its
version, contract program hash, timeout, operator, keys, amounts, or payout
destinations are invalid. Two peers deriving the same agreement MUST obtain
exactly the same escrow address.

Rationale: removing central custody removes the single point of failure. The
contract, not a server, enforces the destinations; the release authority decides
when to pay the buyer, and the timeout lets the seller recover otherwise. A new
escrow version can add an independent arbiter without changing the custody
boundary.

### II. Keys Stay on the User's Device

Private keys, mnemonics, and signing capability MUST remain on a device
controlled by the user. Signing MAY be performed by an embedded signer inside
the client application or by a local daemon on the same device. A hosted or
shared service MUST never receive keys or sign on the user's behalf. The client
MUST use platform secure storage (Android Keystore/StrongBox or equivalent) and
MUST provide an encrypted backup/export path. Secrets MUST never be written in
clear text, returned over RPC, or emitted in logs, errors, or telemetry. When a
daemon is used, its RPC MUST bind to loopback by default and MUST enforce an
`Origin` allowlist; it MUST NOT be exposed on `0.0.0.0` without an
authentication layer. The keystore MUST remain encrypted with scrypt +
AES-256-GCM or an equivalent authenticated cipher.

Rationale: the invariant is that no third party can sign for the user, not that
a particular process must exist. Allowing an embedded signer keeps the
educational APK viable while preserving the same custody boundary.

### III. Validate All Untrusted Input at Runtime

Every value that originates from a relay, DM, escrow agreement, RPC parameter,
CLI argument, or configuration file MUST be validated at runtime before use:
types, string lengths, `hex64` encoding, enum states, numeric limits, and
protocol/contract versions. Parsers MUST tolerate unknown extra data only where
the protocol permits it and MUST reject malformed or out-of-range data. The
signing boundary (embedded signer or daemon) MUST validate parameters
independently of the UI. Dispute takes and resolutions MUST be filtered by
announcement event id and by an authorized solver; NIP-09 deletions MUST apply
only when signed by the referenced event's author; ratings MUST count only for
successful orders, without self-rating and with a role consistent with the
rater's side.

Rationale: relays and peers are untrusted; strict validation is the only thing
that prevents malformed, replayed, or spoofed events from corrupting trade state
or releasing funds incorrectly.

### IV. Versioned Protocol Interoperability

For every protocol element it implements, the project MUST follow the shared
Nostr protocol: orders as NIP-69 kind `38383`, trade messages as NIP-17 DMs,
and, when disputes, ratings, or a solver registry are implemented, kinds
`38387`/`38388`/`38390`, `38384`, and `38389` signed by the configured
coordinator. Every persisted agreement and protocol extension MUST carry an
explicit version and strict validation on receipt. Any change to a shared event
schema MUST be applied atomically across the projects that implement it; a
change that breaks older peers MUST introduce a new version and keep a
documented compatibility rule. Legacy agreements without a required field MUST
be rejected or handled by an explicit, deterministic compatibility rule, never
by silent defaulting.

Rationale: independent repositories and older clients share one wire format;
versioning is the only way to evolve it without splitting the network.

### V. Durable State and Recovery

Trade state MUST be durable and recoverable. In a daemon deployment, the daemon
owns state in SQLite with versioned, forward-only migrations applied at startup.
In a client-only deployment, the app owns state in a local database
(SQLite/Room or equivalent) with migrations; secrets MUST remain in platform
secure storage and sensitive fields MUST be encrypted at rest. The app MUST
reconcile with relays and the operator on restart. In both profiles,
operations, messages, escrows, and read cursors MUST survive process death;
publishing MUST be idempotent by event id; terminal transitions MUST NOT apply
twice; and relay connections MUST reconnect with backoff. The UI MUST NOT be the
only holder of state required to complete or recover a trade.

Rationale: a P2P trade spans minutes to days and cannot depend on an open
screen; persistence plus idempotency is what makes recovery reliable in both
profiles.

## Security, Privacy, and Deployment Constraints

- The coordinator `nsec` controls who may resolve disputes. It MUST be kept
  offline, supplied through `--secret-file` or `NOSTR_SECRET`, and never passed
  on a command line or committed.
- `.env` files, `*.nsec`, files with "secret" in the name, real keys,
  `node_modules/`, `dist/`, and `*.tsbuildinfo` MUST NOT be committed.
- Logs MUST NOT contain mnemonics, keys, macaroons, full PSBTs, complete Ark
  addresses, or decrypted private payloads.
- Publishing a new solver registry MUST NOT alter existing escrows: each
  agreement fixes its solver set at creation. Any listed key gains spending
  authority over new escrows, so the registry is a real trust boundary.
- In daemon mode, an HTTPS-served client cannot open `ws://127.0.0.1:9100`
  because of mixed content. A deployment MUST provide a compatible secure
  transport before it is considered production-ready.
- In embedded-signer mode, signing MUST NOT be exposed over a network socket.
  The APK MUST store keys in an encrypted vault backed by Android
  Keystore/StrongBox and MUST disable mainnet for educational builds unless a
  release explicitly enables it.
- Backup and restore procedures MUST preserve database integrity and the
  encrypted wallet, and MUST be exercised before a release is called viable.

## Development Workflow and Quality Gates

- The root directory coordinates the existing projects and the educational
  client. Each project's `AGENTS.md` is binding for changes in that project and
  takes precedence over general guidance here.
- `arkade-p2pd` (TypeScript): run `npm run typecheck && npm run lint &&
  npm run build && npm test` before closing a change.
- `arkade-p2p-nostr` (React + Vite): run `npx tsc -b && pnpm test &&
  pnpm build && pnpm lint` before closing a change.
- `arkade-p2p-coordinator` (CLI): run `pnpm build && pnpm test && pnpm lint`
  before closing a change.
- `arkade-p2p-lite` (Expo/React Native): run `npm run typecheck && npm run lint
  && npm test && npm run compile:escrow` before closing a change. The compiled
  escrow program hash MUST match the committed program.
- New parsers and validators MUST ship with unit tests covering malformed
  input, boundary values, and events signed by unauthorized keys. Escrow and
  signing changes MUST add pure tests where possible and MUST document manual
  verification on mutinynet where not.
- Commits MUST follow conventional format (`feat(...)`, `fix(...)`, `test(...)`,
  `chore(...)`). Pushing or force-pushing MUST NOT happen without an explicit
  user request.
- Any change that touches shared protocol or RPC names MUST update the peer
  repository in the same body of work and keep parameter shapes synchronized
  (`arkade-p2pd/src/rpc/server.ts`, `arkade-p2p-nostr/src/lib/daemon/client.ts`,
  and `identity.ts`).
- Android APK builds MUST run in GitHub Actions with locked dependency installs
  and MUST upload the APK as a workflow artifact. A developer MUST NOT need to
  install Node, Java, the Android SDK, or Gradle locally to produce a testable
  APK. Release signing keys MUST come from GitHub Secrets and MUST NOT be
  committed.

## Governance

This constitution supersedes conflicting local practices. Per-project
`AGENTS.md` files, runbooks, and ADRs provide implementation detail but MUST NOT
contradict these principles; a genuine conflict MUST be resolved by amending
this document first.

Amendments require: (1) a written proposal stating the change and its
rationale, (2) an explicit version bump under the policy below, (3) updates to
any affected template or runbook, and (4) a Sync Impact Report recorded during
review. Amendments take effect once merged and the version line below is
updated.

Versioning follows semantic versioning: MAJOR for removing or redefining a
principle in a backward-incompatible way; MINOR for adding a principle or
materially expanding guidance; PATCH for clarifications, wording fixes, or
non-semantic refinements.

Every pull request and review MUST verify compliance with these principles.
Non-compliance MUST be either fixed or documented as a justified, time-bounded
exception in the review record. Complexity and new dependencies MUST be
justified against the simplest option that satisfies the requirement.

**Version**: 3.0.1 | **Ratified**: 2026-11-30 | **Last Amended**: 2026-11-30
