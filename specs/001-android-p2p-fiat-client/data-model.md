# Data Model: Android P2P Fiat Client with Arkade Escrow

**Date**: 2026-11-30
**Feature**: [spec.md](./spec.md) | [Plan](./plan.md)

The app stores durable state in local SQLite through `expo-sqlite`. Secrets are
not stored here; the mnemonic and private keys live in an encrypted vault in
`expo-secure-store` backed by Android Keystore. Public keys, addresses, contract
parameters, and trade data are stored for recovery and display.

Use one SQL executor per database file for the whole process. The SDK contract
repository and the app tables can share one database, but they must use the
same executor.

## Tables

### `schema_migrations`

| Column | Type | Notes |
|---|---|---|
| `version` | INTEGER PK | Migration number |
| `applied_at` | TEXT | ISO-8601 timestamp |

### `wallet_profiles`

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | Local profile id |
| `nostr_pubkey` | TEXT | 64-char hex |
| `arkade_pubkey` | TEXT | x-only or compressed public key |
| `arkade_address` | TEXT | User's receiving address |
| `created_at` | TEXT | ISO-8601 |
| `backup_confirmed_at` | TEXT NULL | Set after the user confirms backup |

Only one profile is active in v1. The table exists so future versions can
support multiple profiles without a destructive migration.

### `settings`

| Column | Type | Notes |
|---|---|---|
| `key` | TEXT PK | Setting name |
| `value` | TEXT | Serialized value |
| `updated_at` | TEXT | ISO-8601 |

Required keys:
- `app.settings.v1` (JSON `AppSettings`: relays, default currency, trade
  timeout, order expiry, optional lock, fixed 10-minute auto-lock)
- `rates.cache.v1` (JSON `{ fetchedAt: number; rates: Record<string, number> }`,
  the last Yadio BTC/fiat map; fresh for one hour)
- `ratings.mine.v1` (JSON array of trade ids already rated by this device; it
  only prevents asking twice and is rebuilt if the app is reinstalled)

The rate cache is informational and is never part of an order, agreement, or
escrow. A corrupt or expired entry is ignored and refetched.

### `arbiter_list_cache`

v0.4: the last verified maintainer list. One row per member; the header fields
are repeated and rewritten on every refresh. The embedded fallback ships in the
JS bundle and is never written here.

| Column | Type | Notes |
|---|---|---|
| `npub` | TEXT PK | Arbiter Nostr pubkey |
| `arkade_pubkey` | TEXT | x-only key bound by the attestation |
| `name` | TEXT | Display label from the list |
| `list_version` | INTEGER | Monotonic version of the signed list |
| `updated_at` | INTEGER | `updatedAt` from the list content |
| `maintainer_pubkey` | TEXT | npub that signed the list |
| `fetched_at` | TEXT | ISO-8601 local fetch time |

Indexes: `(list_version)`.

### `orders`

The `status` mirrors the NIP-69 `s` tag so the local book and the published
replacement events never disagree.

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | NIP-69 `d` tag |
| `event_id` | TEXT | Nostr event id |
| `side` | TEXT | `buy` or `sell` |
| `sats` | INTEGER | Positive, >= 500 |
| `fiat_amount` | TEXT | Decimal string, positive |
| `currency` | TEXT | `CUP`, `USD`, or `EUR` |
| `payment_method` | TEXT | Free text, <= 80 chars |
| `maker_pubkey` | TEXT | 64-char hex |
| `expires_at` | TEXT | ISO-8601 |
| `status` | TEXT | `pending`, `in-progress`, `success`, `canceled`, `expired` (NIP-69 `s` tag) |
| `raw_event` | TEXT | Canonical JSON of the signed event |
| `created_at` | TEXT | ISO-8601 |
| `updated_at` | TEXT | ISO-8601 |

Indexes: `(status, expires_at)`, `(maker_pubkey)`, `(currency)`.

The NIP-69 mapping is:
`sats` = `amt`, `fiat_amount` = `fa`, `currency` = `f`, `payment_method` = `pm`,
`side` = `k`, `expires_at` = `expires_at`, maker = event `pubkey`.

### `trades`

| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | Deterministic trade id |
| `order_id` | TEXT FK | References `orders.id` |
| `sats_seller_pubkey` | TEXT | Nostr pubkey of the party selling sats |
| `fiat_buyer_pubkey` | TEXT | Nostr pubkey of the party buying sats |
| `sats` | INTEGER | Agreed amount, >= 500 |
| `fiat_amount` | TEXT | Decimal string |
| `currency` | TEXT | `CUP`, `USD`, or `EUR` |
| `payment_method` | TEXT | Copied from the order |
| `status` | TEXT | See state machine |
| `escrow_address` | TEXT | Derived contract address |
| `escrow_agreement_hash` | TEXT | Hash of canonical parameters |
| `contract_program_hash` | TEXT | Hash of the committed compiled program |
| `funding_txid` | TEXT NULL | Funding transaction id |
| `release_txid` | TEXT NULL | `complete` transaction id |
| `resolve_txid` | TEXT NULL | v0.4: arbiter `resolve` transaction id |
| `cancel_txid` | TEXT NULL | `cancel` transaction id |
| `dispute_opened_at` | TEXT NULL | v0.4: when the buyer opened the dispute |
| `dispute_arbiter_pubkey` | TEXT NULL | v0.4: npub of the arbiter who resolved |
| `funded_at` | TEXT NULL | ISO-8601 |
| `fiat_sent_at` | TEXT NULL | ISO-8601 |
| `released_at` | TEXT NULL | ISO-8601 |
| `refunded_at` | TEXT NULL | ISO-8601 |
| `created_at` | TEXT | ISO-8601 |
| `updated_at` | TEXT | ISO-8601 |

Indexes: `(status)`, `(order_id)`, `(sats_seller_pubkey)`,
`(fiat_buyer_pubkey)`.

The sats seller is always the party that funds the escrow and holds the release
authority, regardless of whether the original order was `sell` or `buy`.

### `escrow_agreements`

| Column | Type | Notes |
|---|---|---|
| `trade_id` | TEXT PK/FK | One agreement per trade |
| `version` | INTEGER | Must be `1` |
| `network` | TEXT | `mutinynet` |
| `program_hash` | TEXT | Hash of the committed compiled program |
| `sats_seller_nostr_pubkey` | TEXT | 64-char hex |
| `fiat_buyer_nostr_pubkey` | TEXT | 64-char hex |
| `sats_seller_arkade_pubkey` | TEXT | x-only key |
| `fiat_buyer_arkade_pubkey` | TEXT | x-only key |
| `release_authority_pubkey` | TEXT | Equal to the sats seller key |
| `seller_payout_script` | TEXT | Hex `{program, version}` |
| `buyer_payout_script` | TEXT | Hex `{program, version}` |
| `sats` | INTEGER | Escrow amount |
| `timeout_at` | INTEGER | Absolute Unix seconds |
| `operator_url` | TEXT | Pinned operator endpoint |
| `emulator_url` | TEXT | Pinned emulator endpoint |
| `operator_exit_delay` | INTEGER | Seconds reported by the operator |
| `operator_server_key` | TEXT | Hex key used in the address |
| `emulator_key` | TEXT | Hex key used by the covenant |
| `release_message_text` | TEXT | `arkade-p2p:release:<tradeId>` |
| `release_message_hash` | TEXT | 64-hex SHA-256 of the text bytes |
| `oracle_message_hash` | TEXT | 64-hex SHA-256 of the 32-byte message hash |
| `arbiter_arkade_pubkeys` | TEXT | v0.4: three x-only keys, canonical ascending order |
| `resolve_message_text` | TEXT | v0.4: `arkade-p2p:resolve:<tradeId>:<sellerPk>:<buyerPk>:<sats>` |
| `resolve_message_hash` | TEXT | v0.4: 64-hex SHA-256 of the text bytes |
| `resolve_oracle_hash` | TEXT | v0.4: 64-hex SHA-256 of the 32-byte message hash |
| `parameters_json` | TEXT | Canonical JSON |
| `parameters_hash` | TEXT | SHA-256 of canonical JSON |
| `address` | TEXT | Derived escrow address |
| `created_at` | TEXT | ISO-8601 |

### `messages`

| Column | Type | Notes |
|---|---|---|
| `event_id` | TEXT PK | Inner NIP-17 rumor id or outer event id |
| `trade_id` | TEXT FK | References `trades.id` |
| `author_pubkey` | TEXT | 64-char hex |
| `kind` | INTEGER | Inner kind, normally `14` |
| `content` | TEXT | Decrypted envelope JSON |
| `created_at` | TEXT | ISO-8601 |
| `received_at` | TEXT | ISO-8601 |

Index: `(trade_id, created_at)`. Duplicate `event_id` is ignored.

### `processed_events`

| Column | Type | Notes |
|---|---|---|
| `event_id` | TEXT PK | Nostr event id |
| `kind` | INTEGER | Event kind |
| `trade_id` | TEXT NULL | Related trade, if any |
| `processed_at` | TEXT | ISO-8601 |

Used to make order and DM replay idempotent across restarts.

### `outbox`

| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK | Autoincrement |
| `event_id` | TEXT | Signed event id |
| `payload` | TEXT | Signed event JSON |
| `status` | TEXT | `pending`, `sent`, `failed` |
| `attempts` | INTEGER | Default 0 |
| `next_attempt_at` | TEXT | ISO-8601 |
| `created_at` | TEXT | ISO-8601 |

Index: `(status, next_attempt_at)`.

### `cursors`

| Column | Type | Notes |
|---|---|---|
| `name` | TEXT PK | e.g. `nostr:dm`, `nostr:orders` |
| `value` | TEXT | Last seen timestamp or event id |
| `updated_at` | TEXT | ISO-8601 |

## State Machine

```text
created
  -> taken
  -> escrow_derived
  -> funded
  -> fiat_sent
  -> released
  -> refunded
  -> cancelled
```

Allowed transitions:

| From | To | Trigger |
|---|---|---|
| `created` | `taken` | Taker accepts an open order |
| `taken` | `escrow_derived` | Both peers derive and match the escrow |
| `escrow_derived` | `funded` | Funding output verified at the escrow address |
| `funded` | `fiat_sent` | Buyer marks fiat sent (notification only) |
| `funded` | `released` | Seller calls `complete`; buyer receives the sats |
| `fiat_sent` | `released` | Seller calls `complete`; buyer receives the sats |
| `funded` | `refunded` | Seller calls `cancel` at or after `timeout_at` |
| `fiat_sent` | `refunded` | Seller calls `cancel` at or after `timeout_at` |
| `created` / `taken` | `cancelled` | Both peers cancel before funding |

Terminal states: `released`, `refunded`, `cancelled`. A terminal transition MUST
not be applied twice.

The `funded → released` and `fiat_sent → released` transitions are the happy
path. The `fiat_sent → refunded` transition is the no-arbiter risk: the seller
can cancel after the timeout even if the buyer says fiat was sent. The UI MUST
warn before the buyer pays.

## Validation Rules

- `sats` is an integer >= 500.
- `fiat_amount` is a positive decimal string with at most 2 fractional digits.
- `currency` is one of `CUP`, `USD`, `EUR`.
- `payment_method` is trimmed, <= 80 characters, and contains no control
  characters.
- `timeout_at` is an absolute Unix timestamp in the future at agreement
  creation, within the configured minimum and maximum.
- `program_hash` equals the hash of the bundled program; otherwise the app
  refuses to create or join the trade.
- `release_message_hash` equals `sha256(utf8(release_message_text))` and
  `oracle_message_hash` equals `sha256(release_message_hash bytes)`.
- `escrow_agreement_hash` is recomputed from `parameters_json` before any spend.
- `escrow_address` must match the address derived from the parameters and the
  compiled program.
- `version` must be exactly `1`; unknown versions are rejected.
- Public keys must be valid x-only keys as required by the SDK.
- No field stores a mnemonic, private key, or decrypted private payload beyond
  the trade message content needed for display.
