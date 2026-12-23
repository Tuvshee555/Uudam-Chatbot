# «Бүртгэл»: who travels, what they paid, what is left

The admin tab that replaces the boss's Excel. `src/lib/register/` (rules, database, Excel file), `src/components/admin/register/` (screens), `src/pages/api/admin/register.ts` (the one route).

## Where each number comes from

| What | Source |
| --- | --- |
| Name, phone, trip, day, people, fare | The contract, read each time and never copied. Correct the contract and the register follows. Somebody without a contract is typed by hand and merged into the contract later. |
| Payments, extra charges, land payments, other costs | One row per amount in `travel_register_entries`. Removing one keeps the row, who removed it and when. |
| Note, channel, due day, confirmed, cancelled, land price | `travel_register`, one row per booking, made the first time something is added. |
| Their Messenger chat | The contract's `sender_id`, or learnt from the first transfer screenshot entered for them. |

A transfer screenshot is only a suggestion. Nothing is counted until staff check the bank and press «Дансанд орсон».

## Rules

- Colours are hers: green came in, pink is owed, yellow is land paid. A whole row turns green when the group is back and nothing is owed by the traveller or to the land company.
- Trips that left before `REGISTER_START` are history: the old Excel did not say when a balance was paid, so what is missing there is never a debt.
- The balance is due 14 days before the trip unless a day is typed.
- A deleted contract, a missing price or a missing day (`problem` in `money.ts`) is shown and not counted until staff put it right.
- Total = the contract's total + extras. Extras and discounts written in the contract are already inside its total and are only shown.
- Profit = total − land price − other costs, and only when the land price is known.

## Who sees land and profit

Only the addresses in `travel_register_settings` under `owners`. The server leaves land prices, land payments, other costs and profit out of the answer for everybody else, also the fact that such an amount exists. An empty list means nobody. An owner changes the list with the gear button.

## Changing it

- Anything new about land or money that only an owner may see must be left out in `readBookings(owner)`, not hidden on the screen. `tests/register-store.test.ts` checks the raw answer.
- Writes go through `inTransaction`, one at a time, so two people cannot enter the same transfer twice.
- `node --import tsx --test tests/register-money.test.ts tests/register-store.test.ts`
