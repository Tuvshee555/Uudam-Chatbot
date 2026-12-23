# «Бүртгэл»: who travels, what they paid, what is left

The admin tab that replaces the boss's Excel. `src/lib/register/` (rules, database, Excel file), `src/components/admin/register/` (screens), `src/pages/api/admin/register.ts` (the one route).

## Where each number comes from

| What | Source |
| --- | --- |
| Name, phone, trip, day, people, fare | The contract, read each time and never copied. Correct the contract and the register follows. Somebody without a contract is typed by hand and merged into the contract later. |
| Payments, extra charges, land payments, other costs | One row per amount in `travel_register_entries`. Removing one keeps the row, who removed it and when. |
| Note, channel, due day, confirmed, cancelled, land price | `travel_register`, one row per booking, made the first time something is added. |
| Who travels, their passports | Worked out each time (`people.ts`) from the passport photos in the linked chat, the register numbers in the contract and what staff decided or typed (`travel_register_people`). A correction to a passport is saved on the photo itself. |
| Office expenses | `travel_register_expenses`, one row per amount, with the month it belongs to. |
| Their Messenger chat | The contract's `sender_id`, or learnt from the first transfer screenshot entered for them. |

A transfer screenshot is only a suggestion. Nothing is counted until staff check the bank and press «Дансанд орсон».

## Rules

- Colours are hers: green came in, pink is owed, yellow is land paid. A whole row turns green when the group is back and nothing is owed by the traveller or to the land company.
- Trips that left before `REGISTER_START` are history: the old Excel did not say when a balance was paid, so what is missing there is never a debt.
- The balance is due 14 days before the trip unless a day is typed.
- A deleted contract, a missing price or a missing day (`problem` in `money.ts`) is shown and not counted until staff put it right.
- Total = the contract's total + extras. Extras and discounts written in the contract are already inside its total and are only shown.
- Profit = total − land price − other costs, and only when the land price is known.

## Who travels

- One person = one passport number or one register number, however many photos were sent. A renewed passport wins over the old one; the same passport sent again does not undo what staff corrected.
- A chat with several trips: photos sent before the first trip left belong to it. A later trip only asks «does this person come too?». A passport that is certainly on one booking is not guessed onto another.
- «Явахгүй» and «явна» are decisions about the person and hold for every photo of them, also one sent later. A note decides nothing (`away` is null): if the contract stops naming somebody, a note alone does not keep them on the trip.
- The contract's Cyrillic name is shown beside the passport's Latin one and never replaces it.
- A passport is missing only for a trip still ahead. History never asks for one.
- Passport photos are hidden after 180 days, but not while their customer has a trip ahead or one that ended within a month (`customerDocuments.ts`).

## Months

- A booking counts in the month its trip leaves. No land price = left out of sales and profit and shown under «Дутуу», so a month never looks better than it was.
- A cancelled booking: what the company still lost is a trip cost; money kept from the customer is shown and not counted.
- Net profit = trip profit − office expenses. «Хувийн» and «Өр, зээл» are listed and not counted.
- An expense of one trip (a ticket, a refund) is written on that booking, not in the office list.

## Travellers' instructions

«Аяллын заавар» is a box in the trip editor (`extra.trip_instructions`) and a section on the trip's page of the website. The bot does not read it.

## Who sees land and profit

Only the addresses in `travel_register_settings` under `owners`. The server leaves land prices, land payments, other costs, profit, months and office expenses out of the answer for everybody else, also the fact that such an amount exists. An empty list means nobody. An owner changes the list with the gear button.

## The screen

The boss works in Excel all day, so the list has to be at least as quick to read as her file (redesign 2026-12-23).

- One customer = one line, 26 px. Nothing wraps: what does not fit is in the tip (a mark in the cell's corner, as an Excel comment has) and in the side panel. Do not put a second line, a badge or a big button into the sheet.
- Her words and shades: «3т 1х», green `#d9ead3`, pink, yellow. A band per departure day carries the sums of the lines under it.
- `RegisterSheet.tsx` is the sheet, `RegisterStatus.tsx` the sums and the zoom under it. Zoom, hidden land columns and the folded menu are kept in the browser (`useStored`).
- Ctrl and the wheel zoom; ↑ ↓ go from customer to customer, Esc closes the panel, Ctrl+B folds the menu.
- What is used now and then goes into a menu (`Menu.tsx`), not into the toolbar.

## Changing it

- Anything new about land or money that only an owner may see must be left out in `readBookings(owner)`, not hidden on the screen. `tests/register-store.test.ts` checks the raw answer.
- Writes go through `inTransaction`, one at a time, so two people cannot enter the same transfer twice.
- `node --import tsx --test tests/register-money.test.ts tests/register-people.test.ts tests/register-store.test.ts`
