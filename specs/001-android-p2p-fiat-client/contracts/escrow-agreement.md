# Contract: Escrow Agreement v2

**Feature**: [spec.md](../spec.md) | **Plan**: [plan.md](../plan.md)

## Purpose

Define the exact parameters both peers must derive for the escrow. If any field
differs, the peers must not fund. Version 2 is a compiled Arkade covenant with
a **1-of-3 curated arbiter panel** (`resolve1`, `resolve2`, `resolve3`) in
addition to `complete`, `cancel`, and `unilateral`.

## Contract Source

Version 2 compiles `arkade-p2p-lite/contracts/escrow.ark` at build time with
`compile` from `@arkade-os/sdk/compiler` and consumes the committed `Program` on
the device via `client.contract`. **Any change to `escrow.ark` changes the
compiled `programHash` and the derived escrow address**, so it must be published
as a new escrow version.

## Roles

| Role | Party | Notes |
|---|---|---|
| `partyA` | sats seller | Funds the escrow externally; receives on `cancel` and on surplus |
| `partyB` | fiat buyer | Receives `amount` on `complete` or `resolve1..3` |
| release authority (`oraclePk`) | sats seller | Signs the trade-specific release attestation |
| arbiters (`arbiter1Pk..3Pk`) | 3 curated arbiters | Sorted ascending; any ONE arbiter can release to `partyB` via `resolve1..3` |
| operator | mutinynet operator | Co-signs and settles; its exit delay and server key are pinned |
| emulator | operator's emulator | Enforces the covenant |

Payout scripts (`partyAScript`, `partyBScript`) are decoded from each party's
external `tark1...` payout address (`sellerPayoutAddress`, `buyerPayoutAddress`),
whose embedded `serverPubKey` MUST match `operatorServerKey`.

## Canonical Parameters

The agreement is a JSON object with these fields, in this order:

```json
{
  "version": 2,
  "network": "mutinynet",
  "tradeId": "<deterministic-trade-id>",
  "orderId": "<nip69-d-tag>",
  "programHash": "<sha256-of-compiled-program-json>",
  "satsSellerNostrPubkey": "<64-hex>",
  "fiatBuyerNostrPubkey": "<64-hex>",
  "satsSellerArkadePubkey": "<x-only-hex>",
  "fiatBuyerArkadePubkey": "<x-only-hex>",
  "releaseAuthorityPubkey": "<x-only-hex>",
  "arbiterArkadePubkeys": ["<x-only-hex>", "<x-only-hex>", "<x-only-hex>"],
  "sellerPayoutAddress": "tark1...",
  "buyerPayoutAddress": "tark1...",
  "sats": 10000,
  "timeoutAt": 1767225600,
  "releaseMessageText": "arkade-p2p:release:<tradeId>",
  "releaseMessageHash": "<64-hex: sha256(utf8(releaseMessageText))>",
  "oracleMessageHash": "<64-hex: sha256(releaseMessageHash bytes)>",
  "resolveMessageText": "arkade-p2p:resolve:<tradeId>:<sellerArkadePk>:<buyerArkadePk>:<sats>",
  "resolveMessageHash": "<64-hex: sha256(utf8(resolveMessageText))>",
  "resolveOracleHash": "<64-hex: sha256(resolveMessageHash bytes)>",
  "operatorUrl": "https://mutinynet.arkade.sh",
  "emulatorUrl": "https://emulator.mutinynet.arkade.sh",
  "operatorExitDelay": 2048,
  "operatorServerKey": "<hex>",
  "emulatorKey": "<hex>"
}
```

Rules:

- `version` MUST be the integer `2`.
- `network` MUST be `mutinynet`.
- `tradeId` MUST be deterministic from `orderId` and the taker's Nostr pubkey.
  It MUST NOT depend on wall-clock time.
- `programHash` MUST equal the lowercase hex SHA-256 of the committed
  `contracts/escrow.program.json`, byte-for-byte.
- `satsSellerArkadePubkey` and `fiatBuyerArkadePubkey` are x-only Arkade keys,
  not Nostr keys.
- `releaseAuthorityPubkey` MUST equal `satsSellerArkadePubkey`.
- `arbiterArkadePubkeys` MUST contain 3 distinct x-only Arkade keys sorted in
  ascending lexicographical order, none of which may equal the seller or buyer
  Arkade key.
- `sellerPayoutAddress` and `buyerPayoutAddress` MUST use the `tark` HRP and
  embed the same `serverPubKey` as `operatorServerKey`.
- `sats` MUST be an integer >= 500.
- `timeoutAt` is an absolute Unix timestamp in seconds.
- `releaseMessageText` MUST be `arkade-p2p:release:<tradeId>` and
  `resolveMessageText` MUST be
  `arkade-p2p:resolve:<tradeId>:<sellerArkadePk>:<buyerArkadePk>:<sats>`.
- Both `oracleMessageHash` and `resolveOracleHash` use the double SHA-256 rule
  (`sha256(sha256(utf8(text)))`).
- `operatorUrl`, `emulatorUrl`, `operatorExitDelay`, and `operatorServerKey`
  MUST match the values resolved from the operator at derivation time.
- `emulatorKey` MUST equal the network's emulator public key constant.

## Canonicalization and Hash

1. Serialize the object with keys in the order above, no whitespace, UTF-8, and
   lowercase hex.
2. Compute `parametersHash = sha256(canonicalJson)` as lowercase hex.
3. Both peers MUST compare the hash before deriving the address.
4. A mismatch MUST block funding.

## Contract Arguments

The compiled program exposes these constructor arguments:

| Argument | Value |
|---|---|
| `partyAPk` | sats seller x-only public key |
| `partyBPk` | fiat buyer x-only public key |
| `oraclePk` | sats seller x-only public key (same as `partyAPk`) |
| `oracleMessageHash` | `sha256(releaseMessageHash bytes)`, 32 bytes |
| `partyAScript.program` | `DefaultVtxo.Script({ pubKey: partyAPk, serverPubKey, csvTimelock: { type: "seconds", value: operatorExitDelay } }).tweakedPublicKey` |
| `partyAScript.version` | `1n` |
| `partyBScript.program` | `DefaultVtxo.Script({ pubKey: partyBPk, serverPubKey, csvTimelock: { type: "seconds", value: operatorExitDelay } }).tweakedPublicKey` |
| `partyBScript.version` | `1n` |
| `amount` | `sats` |
| `timeoutAt` | `timeoutAt` |
| `exit` | `BigInt(timelockToSequence({ type: "seconds", value: operatorExitDelay }))` |

`exit` MUST be a multiple of 512 and at least the operator's
`unilateralExitDelay`; the operator rejects a block-based or shorter exit path.
`partyAScript.program` and `partyBScript.program` are the tweaked keys of each
party's default vault script for the pinned operator key and exit delay, not
their Nostr keys. `partyAPk`/`partyBPk` are the untweaked x-only keys used by
`unilateral`.

## Address Derivation

1. Load the program whose hash equals `programHash`.
2. Connect to the pinned `operatorUrl` and `emulatorUrl`.
3. Resolve the operator key, emulator key, and unilateral exit delay.
4. Reject the agreement if the resolved values differ from the pinned values.
5. Build the contract with `client.contract(program, args)`.
6. Read `contract.address`.
7. Both peers MUST display the same address and hash.
8. The address MUST be re-derived from the stored parameters before any spend.

## Funding

- The sats seller funds the escrow from the app wallet.
- The funding transaction MUST pay exactly `sats` to the escrow address. The
  escrow's `amount` is the agreed `sats`, so no surplus output is expected.
- A different amount or a different address MUST NOT be accepted as funded.
- The app MUST wait for the output to be visible through the indexer and
  verified against the contract script before allowing the buyer to mark fiat
  as sent.

## Release

- The sats seller signs the 32-byte `releaseMessageHash` with BIP340 Schnorr.
- The seller calls `complete` with `{ arkadeScript: [releaseMessageHashBytes,
  signature] }` on a **single-input** spend.
- The covenant requires `sha256(oracleMsg) == oracleMessageHash`, so the
  stored `oracleMessageHash` is the double hash of `releaseMessageText`.
- Output 0 MUST pay `partyBScript` at least `amount`. With exact funding there
  is no surplus; any surplus above 330 sats would have to go to
  `partyAScript` on output 1, and a smaller surplus is unconstrained.
- The operator's emulator enforces the covenant and settles the spend.
- Anyone may submit the spend; the address pins the destination, and only the
  seller's signature authorizes the release.
- The buyer does not sign and does not need to be online.
- The release MUST be recorded idempotently and MUST NOT be applied twice.

## Cancel

- The seller calls `cancel` only at or after `timeoutAt`.
- The covenant requires a **single-input** spend and pays the whole input value
  to `partyAScript` on output 0.
- The operator's emulator enforces the timeout against its enclave clock, not
  the device clock.
- Anyone may submit the spend after the timeout; it can only pay the seller.
- After `timeoutAt`, both `complete` and `cancel` are valid. The first valid
  spend accepted by the emulator wins. The UI MUST warn about this race.
- A released trade MUST NOT also be cancelled.

## Unilateral Exit

`unilateral` is the emergency path. It requires the buyer and seller signatures
after the operator's exit delay. Version 1 documents it but does not expose a
routine UI; it is not a substitute for an arbiter.

## Rejection Rules

Reject the agreement before funding or spending when:

- `version` is unknown;
- `network` is not enabled;
- `programHash` does not match the bundled program;
- any key is malformed, missing, or duplicated;
- the buyer and seller keys are the same;
- `releaseAuthorityPubkey` differs from the seller key;
- a payout address has the wrong HRP or cannot be decoded;
- `partyAScript.program` or `partyBScript.program` is not the tweaked key
  derived from the corresponding party key, operator key, and exit delay;
- `releaseMessageText` is not `arkade-p2p:release:<tradeId>`;
- `releaseMessageHash` or `oracleMessageHash` does not match the recomputed
  double hash;
- `sats` is below the minimum;
- `timeoutAt` is in the past or outside the configured range;
- `operatorExitDelay` is not a multiple of 512, or the resolved operator exit
  delay, operator key, or emulator key differs from the agreement;
- the derived address does not match the stored address;
- the hash does not match the canonical parameters.
