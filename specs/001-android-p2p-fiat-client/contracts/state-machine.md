# Contract: Trade State Machine

**Feature**: [spec.md](../spec.md) | **Plan**: [plan.md](../plan.md)

## States

| State | Meaning |
|---|---|
| `created` | The taker accepted the order; the trade exists locally. |
| `taken` | Both peers exchanged the take and terms. |
| `escrow_derived` | Both peers derived the same escrow agreement and address. |
| `funded` | The sats seller's funding output is verified. |
| `fiat_sent` | The fiat buyer marked fiat as sent (notification only). |
| `released` | `complete` settled and the buyer received the sats. |
| `refunded` | `cancel` settled and the seller recovered the sats. |
| `cancelled` | Both peers cancelled before funding. |

Terminal states: `released`, `refunded`, `cancelled`.

## Transitions

| From | Event | Guard | To | Side effect |
|---|---|---|---|---|
| `created` | `take` received | order open, not expired | `taken` | Persist roles and terms |
| `taken` | `terms` + `escrow_derived` received | addresses, parameters hash, and program hash match | `escrow_derived` | Persist agreement |
| `escrow_derived` | funding observed | output script and amount match | `funded` | Persist funding txid |
| `funded` | `fiat_sent` received | valid envelope, known trade | `fiat_sent` | Persist notification |
| `funded` / `fiat_sent` | `released` received or local `complete` confirmed | release txid valid and pays the buyer | `released` | Persist release txid, terminal |
| `funded` / `fiat_sent` | `refunded` received or local `cancel` confirmed | current time >= `timeoutAt`, cancel txid valid and pays the seller | `refunded` | Persist cancel txid, terminal |
| `created` / `taken` | mutual cancel | no funding exists | `cancelled` | Persist reason, terminal |

## Guards

- A transition MUST be rejected if the current state is not the `From` state.
- A terminal state MUST NOT transition again.
- `escrow_derived` requires the address, the parameters hash, and the program
  hash to match.
- `funded` requires the actual escrow output amount to equal `sats` and the
  output script to equal the contract script.
- `fiat_sent` carries no signature and changes no funds.
- `released` requires a valid `complete` (or arbiter `resolve1..3`) transaction
  id AND verifying against the operator index that the escrow output is no
  longer unspent.
- `refunded` requires the current time to be at or above `timeoutAt`, a valid
  `cancel` transaction id, AND verifying against the operator index that the
  escrow output is no longer unspent.
- `escrow_derived -> cancelled` MUST check the operator index first and reject
  cancellation if funding has already arrived.
- After `timeoutAt`, both `complete` and `cancel` are valid. The first valid
  spend accepted by the operator's emulator wins. The UI MUST show this warning.
- A `fiat_sent` trade may still be refunded after `timeoutAt`. This is the
  no-arbiter risk and MUST be shown to the buyer before fiat payment.

## Idempotency

- Outer Nostr events are keyed by event id.
- Inner NIP-17 rumors are keyed by rumor id.
- Applying the same event twice MUST be a no-op.
- Applying a terminal transition twice MUST be a no-op.
- A replay from a cursor MAY re-deliver events; the state machine must converge
  to the same state.

## Recovery

On startup:

1. Load all non-terminal trades.
2. Re-derive each escrow agreement and verify the stored address, parameters
   hash, and program hash.
3. Query the operator/contract manager for the escrow outputs and their state.
4. Replay relay events from the last cursor.
5. Apply transitions idempotently.
6. Surface any trade that needs user action:
   - the seller must fund;
   - the buyer must pay fiat or wait;
   - the seller must release or cancel;
   - the timeout is near or passed.
