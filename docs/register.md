# «Бүртгэл»: who travels, what they paid, what is left

The admin tab that replaces the boss's Excel. `src/lib/register/` (rules, database, Excel file), `src/components/admin/register/` (screens), `src/pages/api/admin/register.ts` (the one route).

## Where each number comes from

| What | Source |
| --- | --- |
| Name, phone, trip, day, people, fare | The contract, read each time and never copied. Correct the contract and the register follows. Somebody without a contract is typed by hand and merged into the contract later. |
| Payments, extra charges, land payments, other costs | One row per amount in `travel_register_entries`. Removing one keeps the row, who removed it and when. |
| Note, channel, due day, confirmed, cancelled, land price | `travel_register`, one row per booking, made the first time something is added. |
| Who travels, their passports | Worked out each time (`people.ts`) from the passport photos in the linked chat, the register numbers in the contract and what staff decided or typed (`travel_register_people`). A correction to a passport is saved on the photo itself. |
| Insurance | `travel_register_insurance`: one row per person sent, with the name, passport and days as they were sent. The return day is typed on the booking (`details.returnDate`, with the departure it was typed for). |
| Facebook name | `travel_senders`, by the linked chat (`chatName`). Shown in the side panel, and the search finds it. The booking's own name stays the contract's. |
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
- «Итгэмжлэл» (`src/lib/guardianConsent.ts`): somebody under 18 on the departure day, and no adult on the booking whose given name is the child's surname (the father). A pink reminder (`ConsentAlarm.tsx`) in «Бүртгэл», «Ирсэн зургууд» and the contract filled from a chat; it blocks nothing. «Ээжтэйгээ яваа» settles it: saved on the passport as `with_mother_on`, for 180 days. A note with «итгэмжлэл», «аавтай» or «ээжтэй» settles it for that booking.
- A passport is missing only for a trip still ahead. History never asks for one.
- Passport photos are hidden after 180 days, but not while their customer has a trip ahead or one that ended within a month (`customerDocuments.ts`).

## Payments on «Явах өдрөөр»

- The payment on a line of «Ирсэн зургууд» → «Явах өдрөөр» is a button (`LeavingPay.tsx`): the amount left is filled in, staff choose «Дансаар», «Pocket» or «Бэлэн» and press «Төлсөн гэж бичих». Lines without a chat have it too.
- It is an ordinary payment (`action: "entry"` of the same route), so «Бүртгэл» and the arrival card agree. How it was paid is the payment's own note (`PAY_WAYS`, `paidBy` in `leaving.ts`); the line then reads «Бүрэн төлсөн · Pocket», also when «покет» was typed in «Бүртгэл».
- A payment written by mistake is taken out in the same window, and can be put back.

## The China arrival card

«Хятадын карт» on a booking's people (`arrivalPack.ts`, `ArrivalPack.tsx`) opens the side panel of the company's Chrome extension at that booking. The panel reads `GET /api/admin/arrival-cards` with the staff member's own sign-in: everybody who still has to enter (from two days ago to three months ahead; no cancelled booking or doubtful day), the photos, our reading of each passport when nothing in it is in doubt, and the days of the trip when exactly one trip fits. From those days it works out the border days and the city, compares our reading with the Chinese site's own, and stops at the declaration and signature. A Mongolian passport without a visa enters visa-free for up to 30 days; a longer trip needs the visa number.

- The two readings differ, or ours is in doubt: `POST {action:"read"}` lets the strong model read the enlarged photo (`arrivalRead.ts`). Two equal readings of three win; what is still open is asked. The answer is kept with the photo, at most two tries a photo and `DAILY_READS` a day. A reading proven by the passport's own check digits (`proven`) needs no third one.
- A person checks every card and presses once for each: only then does the panel put in their own saved signature and submit.
- `POST {action:"send"}` puts one QR picture into the family's Messenger chat (`arrivalSend.ts`), only after staff press the button. The chat is looked up from the booking, never taken from the browser. `travel_arrival_sends` keeps what was sent, so a second press sends nothing twice. Facebook refuses whoever has not written for 24 hours; staff send those by hand from Downloads.
- Only families whose payment staff have written down are offered (`confirmed`); the others stand folded below, and a person has to choose to fill one in anyway.
- `POST {action:"mark"}` (`arrivalMarks.ts`, `travel_arrival_marks`) says a family is done: `filed` by the panel itself, `sent` when staff sent the QR by hand, `own` when the travellers filed it themselves. `filed` never replaces the other two.
- `POST {action:"chat"}` (`chatPhotos.ts`) reads the family's own Facebook chat and fetches the photos that never reached us, as happens while a page's token is refused. They go through the ordinary photo queue. The panel asks by itself for families who leave within a week and lack a passport (a chat at most every six hours), and on a press of «Чатаас хайх»; at most 150 photos a day. A customer of the other page is asked of that page's own server (`GET /api/admin/chat-photos`, read only).
- `POST {action:"upload"}` (`arrivalUpload.ts`) keeps a passport photo with the booking and reads it; `POST {action:"look"}` reads a passport of somebody who is not in the register and keeps nothing but a hash. The small model reads first; the strong one is asked only when the check digits at the bottom of the passport do not prove the reading. `DAILY_UPLOADS`, `DAILY_LOOKS` and `LOOK_TRIES` cap the cost.
- A booking tied to no chat (Viber, the office) takes the passports of a chat that is certainly theirs, by whole name (`placeByName` in `people.ts`): one passport proven by its register number, or two names in the same chat.
- A photo with several passports is taken apart (`passportSplit.ts`): each person gets a row and a cut of the photo (`photo_cut`), and files are named after the passport.
- The panel is installed from `public/khyatad-kart.html`: `khyatad-kart.cmd` puts it into `%LOCALAPPDATA%\UudamKart` and asks for a later version every ten minutes (`khyatad-kart.json`: version and SHA-256 of the zip). The panel takes later files by itself when it is idle or closed. So pushing a new zip updates every computer. The zip and the json are made by `release.py` in the extension's own repository, never by hand.

## Insurance

«Даатгал» on a departure lists everybody who leaves that day (`insurance.ts`, `RegisterInsurance.tsx`). Staff copy the list or download the Excel and send it to the insurer themselves. Nothing is sent from here.

- The insured days must be the real ones. A contract has no return day, so it comes from the length in the trip's name or from staff. The week that «Аялж байна» assumes is never used: without a return day nobody can be sent. When the departure moves, it is asked for again.
- A return day is offered from the company's own trips to the same places (`returnOffers`, `/api/admin/contract-trips?lengths=1`) and is saved only when somebody presses it. No offer is better than one of another trip.
- «Дутуу»: no passport, no birth date, no Latin name, no return day, a passport that runs out on the way. They cannot be ticked. A number that looks misread, or a missing register number, is only pointed out.
- More passports than the contract has people: nobody of that booking is ticked by itself, or somebody who is not going would be insured.
- «Илгээсэн» keeps what was on the screen. If the passport, name, birth date or days change afterwards, the person is on the list again with what changed. Whoever joins later is simply not sent yet.
- «Даатгуулсан» works without «Илгээсэн», also for somebody incomplete: insured some other way.
- Somebody sent who is not going any more, or whose trip was cancelled, stays in red until staff press «Хэлсэн». A deleted contract stays in the register for that long too.
- «Даатгал дутуу» counts those who leave within `INSURE_DAYS`.
- «Зургуудыг хуулах» (`PhotoCopy.tsx`, `src/lib/photoFiles.ts`; also on a booking's people and in «Ирсэн зургууд») copies the passport photos as separate files. A page can put only one picture on the clipboard, so it hands them to a small Windows helper on the same computer (`public/zurag-huulagch.cmd`, installed once, listens on localhost:47631 and answers only our two admin origins), which copies the files; Ctrl+V then pastes them all. Its copies are deleted after a day. While the helper is missing the page explains how to install it, notices it by itself, and offers plain downloads. The same passport number goes once.
- The file and the message hold no phone, price or customer name.

## Months

- A booking counts in the month its trip leaves. No land price = left out of sales and profit and shown under «Дутуу», so a month never looks better than it was.
- A cancelled booking: what the company still lost is a trip cost; money kept from the customer is shown and not counted.
- Net profit = trip profit − office expenses. «Хувийн» and «Өр, зээл» are listed and not counted.
- An expense of one trip (a ticket, a refund) is written on that booking, not in the office list.

## Travellers' instructions

«Аяллын заавар» is a box in the trip editor (`extra.trip_instructions`) and a section on the trip's page of the website. The bot does not read it.

## Her Excel in Google Drive

The boss still types in her own Excel. `sheet.ts` reads it, `sheetPlan.ts` compares, `sheetStore.ts` writes, `/api/admin/register-sheet` is the route, «Drive-ийн Excel-ээс шинэчлэх» in the gear menu the screen (owners only). One direction: nothing goes back to her file.

- The tab with the most departures around today is read. One customer = the lines from a day in P to the next one: name N or M, people Q, fares T with their sum, paid U, left V. A second price per person in U moves paid to V and left to W.
- Money is used only when her numbers prove each other: paid + left = total. A green «left» came in, a pink one did not. Any other colour is a question, unless a transfer picture of that amount is in the customer's chat.
- A new payment takes its day and picture from that transfer. No picture = no day; it is never guessed.
- What a person typed is never changed or removed. Rows this sync wrote (`created_by = 'Drive'`) follow her corrections. An amount staff took out does not come back.
- The land price must multiply out and be for as many people as pay.
- Everything else goes on the list of doubts in the dialog and is not written: totals or payments that differ, two contracts, a wrong year, somebody who is not in her file.
- By itself: the dialog makes an Apps Script with a key of its own (only its hash is kept). It looks every 15 minutes and sends the file only when it has changed, so an idle file never wakes the database.

## Who sees land and profit

Only the addresses in `travel_register_settings` under `owners`. The server leaves land prices, land payments, other costs, profit, months and office expenses out of the answer for everybody else, also the fact that such an amount exists. An empty list means nobody. An owner changes the list with the gear button.

## The screen

The boss works in Excel all day, so the list has to be at least as quick to read as her file (redesign 2026-12-23).

- One customer = one line, 26 px. Nothing wraps: what does not fit is in the tip (a mark in the cell's corner, as an Excel comment has) and in the side panel. The day of each payment, the names of other costs and «Явсан» have columns of their own: they were hidden in tips once and she missed them. Do not put a second line, a badge or a big button into the sheet.
- Her words and shades: «3т 1х», green `#d9ead3`, pink, yellow. A band per departure day carries the sums of the lines under it.
- `RegisterSheet.tsx` is the sheet, `RegisterStatus.tsx` the sums and the zoom under it. Zoom, hidden land columns and the folded menu are kept in the browser (`useStored`).
- Ctrl and the wheel zoom; the arrows and Tab go from cell to cell, Ctrl+C copies one, Esc closes the panel, Ctrl+B folds the menu.
- The keyboard's own focus is the selected cell (`data-cell="id:column"`), so moving about renders nothing.
- What is used now and then goes into a menu (`Menu.tsx`), not into the toolbar.

### Typing in the cells

One press selects a cell, typing or a second press opens it (`RegisterCell.tsx`), Enter saves and goes one line down, Esc throws it away. A finger opens the side panel instead.

- The forms are the side panel's own (`RegisterEntries`, `LandPrice`, `RegisterNote`), with the same drafts, so a rule is written once.
- «Төлсөн» never overwrites: what is typed is one more payment, with its day. A minus in front is money back. An amount left without Enter is kept and marked `!` on its cell; a note and a due day are saved when they are left.
- What the server refused waits on its own line («Дахин илгээх»), never in the box where the next amount is typed. Somebody with something unsaved who is not on the screen is named above the list (`draftBookings`).
- «Төлсөн өдөр» edits the day of a payment already there. «Үлдэгдэл» is worked out and cannot be typed.
- A due day without a year is the last such day before the trip (`dueTyped`), and the form always shows the whole day it understood.
- The line being typed on stays listed until its form closes, and the «same payment?» question waits for it (`editing` in `RegisterTab`).
- A land price over 50,000 yuan for one person is refused: it is tugrik typed as yuan.
- Name, trip, day, people and fare are the contract's. Typing there opens the panel and says so.
- A payment without a day (the old Excel) shows «өдөр?»; the day is put in by pressing it (`entryDay`). The amount itself is never edited.

### «Самбар»

The first screen until somebody chooses another (`admin.register.view`). `overview.ts` works it out, `RegisterHome.tsx` and `RegisterCharts.tsx` draw it (plain HTML, no chart library).

- Every number opens the customers behind it, and the list then shows the same sum. A new one needs a filter in `inFilter` or a `Pick`, which the Excel file follows too.
- Draw only what the register knows. Money by the day it came in is left out: most payments from before the register have no day. Profit by month stays a table while most months lack land prices.
- No decoration: a bar, a meter or a split bar that answers one question. Late is red, came in is green, still owed is pink.

## Changing it

- Anything new about land or money that only an owner may see must be left out in `readBookings(owner)`, not hidden on the screen. `tests/register-store.test.ts` checks the raw answer.
- Writes go through `inTransaction`, one at a time, so two people cannot enter the same transfer twice.
- `node --import tsx --test tests/register-money.test.ts tests/register-insurance.test.ts tests/register-overview.test.ts tests/register-people.test.ts tests/register-sheet.test.ts tests/register-store.test.ts`
