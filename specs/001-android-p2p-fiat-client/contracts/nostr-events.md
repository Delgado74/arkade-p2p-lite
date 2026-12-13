# Contract: Nostr Events and Trade Messages

**Feature**: [spec.md](../spec.md) | **Plan**: [plan.md](../plan.md)

## Order Event

**Kind**: `38383` (NIP-69 addressable order)
**Status tag**: `s = pending`
**Platform tag**: `y = arkade-p2p`
**Document tag**: `z = order`

Standard tags used by v1:

| Tag | Value | Required |
|---|---|---|
| `d` | Local order id | yes |
| `k` | `sell` or `buy` | yes |
| `f` | `CUP`, `USD`, or `EUR` | yes |
| `s` | `pending` | yes |
| `amt` | Integer sats >= 500 | yes |
| `fa` | Positive decimal fiat amount, max 2 decimals | yes |
| `pm` | Free-text payment method, <= 80 chars | yes |
| `expires_at` | Unix seconds when the pending order expires | yes |
| `expiration` | Unix seconds for relay deletion (NIP-40) | yes |
| `network` | `mutinynet` | yes |
| `layer` | `arkade` (extension; other clients ignore it) | yes |
| `y` | `arkade-p2p` | yes |
| `z` | `order` | yes |

The content is empty. The event is signed by the maker's Nostr key.

## Order Validation

Reject an order when:

- any required tag is missing or duplicated;
- `k` is not `sell` or `buy`;
- `f` is not `CUP`, `USD`, or `EUR`;
- `s` is not `pending`;
- `amt` is not an integer >= 500;
- `fa` is not a positive decimal with at most 2 decimals;
- `pm` is empty, longer than 80 characters, or contains control characters;
- `expires_at` is in the past;
- `network` is not `mutinynet`;
- `y` is not `arkade-p2p` or `z` is not `order`;
- the event signature is invalid.

## Order Status Lifecycle

The maker owns the order status. It publishes a replacement event with the same
`d` tag whenever the status changes:

```text
pending -> in-progress -> success
                      -> canceled
         -> expired
```

- Takers MUST only take orders with `s = pending`.
- When the maker accepts a take, it MUST publish `s = in-progress` before or
  while replying with `terms`. This removes the order from the book and blocks
  a second take.
- When the trade reaches `released`, the maker publishes `s = success`.
- When the trade is cancelled or refunded, the maker publishes `s = canceled`.
- If the order reaches `expires_at` while still `pending`, the maker publishes
  `s = expired` and sets `expiration` for relay deletion.
- If the maker goes offline before publishing `in-progress`, the take is not
  accepted; the taker must not fund anything.

## Trade DM Envelope

Trade messages travel inside NIP-17 gift-wrapped DMs:

- Outer event: kind `1059`.
- Inner event: kind `14` (private direct message).
- The inner content is a JSON object:

```json
{
  "v": 1,
  "type": "trade",
  "tradeId": "<id>",
  "orderId": "<id>",
  "from": "<nostr-pubkey>",
  "body": {}
}
```

Rules:

- `v` MUST be `1`.
- `type` MUST be `trade`.
- `from` MUST equal the real author of the inner event.
- `tradeId` and `orderId` MUST reference a known trade.
- Unknown `body` fields MAY be ignored; unknown `v` MUST be rejected.
- The message MUST be idempotent by the inner rumor id.
- The app SHOULD include a `subject` tag `arkade-p2p:<tradeId>` for readability.
- The app MAY send a self-copy so the sender can recover its own message from
  relays.

## Message Types

| `body.type` | Direction | Required fields |
|---|---|---|
| `take` | taker -> maker | `nostrPubkey`, `arkadePubkey`, `payoutAddress`, `acceptedTerms`, optional `timeoutAt` when the taker is the sats seller |
| `terms` | maker -> taker | `tradeId`, `arkadePubkey`, `payoutAddress`, `parametersHash`, `timeoutAt`, optional `escrowAddress`, optional `arbiterArkadePubkeys` (3 sorted x-only keys) |
| `escrow_derived` | taker -> maker | `tradeId`, `escrowAddress`, `parametersHash`, `programHash` |
| `funded` | seller -> buyer | `tradeId`, `fundingTxid`, `escrowAddress`, `sats` |
| `fiat_sent` | buyer -> seller | `tradeId`, `fiatAmount`, `currency`, `paymentMethod` |
| `released` | seller -> buyer | `tradeId`, `releaseTxid`, optional `escrowAddress` |
| `refunded` | seller -> buyer | `tradeId`, `cancelTxid`, optional `escrowAddress` |
| `cancel` | both, before funding | `tradeId`, optional `reason` |
| `chat` | both | `tradeId`, `text` |

`take` and `terms` establish the roles:

- In a `sell` order, the maker is the sats seller and the taker is the fiat
  buyer.
- In a `buy` order, the maker is the fiat buyer and the taker is the sats
  seller.

Every trade has exactly one sats seller. Only the sats seller funds the escrow
and holds the release authority.

The sats seller proposes the exact `timeoutAt` in the first message it sends:
`terms` when the maker is the sats seller, or `take` when the taker is the sats
seller. The other peer accepts that exact value, and it becomes part of the
canonical agreement. The `arkadePubkey` and `payoutAddress` in each message
belong to the sender. The current implementation always includes `timeoutAt`
in both messages; only the sats seller's value is authoritative. `terms` may
also carry `escrowAddress` so the taker can compare the derived address before
funding.

## State Notification Rules

- `terms` MUST include the exact `timeoutAt` that both peers will pin in the
  agreement.
- `escrow_derived` MUST be sent only after both peers independently derive the
  same address and hash. A mismatch blocks funding.
- `funded` MUST be sent only after the seller verifies the output at the escrow
  address and amount.
- `fiat_sent` is a notification only. It contains no signature and moves no
  funds.
- `released` and `refunded` are terminal and MUST NOT be sent twice for the same
  trade.
- A duplicate event id MUST update nothing.
- A message for an unknown trade MUST be ignored and logged without secrets.

## Relay Rules

- Subscribe to orders with kind `38383` and `#y = arkade-p2p`. Filter
  `network = mutinynet` and `z = order` client-side, because relays index
  single-letter tags reliably.
- Subscribe to NIP-17 wraps with kind `1059` and `#p = user pubkey`.
- Persist a cursor per subscription and replay from the last cursor with a
  small overlap.
- Deduplicate by outer event id and by inner rumor id.
- Reconnect with backoff and surface relay health in settings.
- Do not log decrypted DM content.
- Deduplicate NIP-69 orders by `(makerPubkey, d)` (NIP-33 addressable key) and
  verify both `getEventHash` and `verifyEvent` before accepting any order.

## Governance & Trust Events (v2)

- **Reputation (`kind 38384`)**: addressable by `d = tradeId`, `p = ratee`,
  `t = arkade-p2p-rating`, `network = mutinynet`, `role`, `outcome`, `txid`.
  Clients MUST verify event hash, signature, `network`, and reject self-ratings.
- **Arbiter Attestation (`kind 38385`)**: addressable by `d = arkadePubkey`,
  `t = arkade-p2p-arbiter`, `n = mutinynet`. Content carries `arkadePubkey`,
  `network`, `since`, `statement`, and `arkadeSignature` (BIP340 Schnorr
  signature by `arkadePubkey` over `sha256("arkade-p2p:arbiter-bind:<nostrPubkey>:<network>")`)
  proving cross-key control.
- **Curated Arbiter List (`kind 38386`)**: addressable by
  `d = arkade-p2p:arbiters:mutinynet`, `t = arkade-p2p-arbiters`,
  `n = mutinynet`, signed by the pinned `MAINTAINER_PUBKEY`. Clients reject any
  version `<=` their cached version (anti-rollback).
