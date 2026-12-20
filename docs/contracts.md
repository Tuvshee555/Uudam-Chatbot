# «Гэрээ» tab

The travel contract, written in the admin. It replaced a separate site (December 2026); nothing links to that site.

- **Wording** lives once, in `src/lib/contracts/text.ts`. The page, the PDF and the Word file are all made from it.
- **Our side** (company, signer, bank line, signature and stamp pictures, number prefix) is in the database, edited
  with the settings button in the tab. Never in the code: the repository is public.
- **Total** = people × price + «Нэмэх» − «Хасах», each once or per person (infants not counted). Clause 3.1 prints every part.
- **Number**: the newest contract's number plus one, skipping numbers in use. A new prefix starts again at 1.
- **PDF** is the browser's own print of `ContractPrintCopy`: always 3 A4 sheets; long names make the letters smaller.
- **Deleting** only hides a contract (`deleted_at`).

- **Name**: Facebook name - trip - how many - departure day, until staff type their own. Names in the order used before
  20 December 2026 still count as automatic. The customer's file has the same name in Latin letters (`sentFileName`).

## «Насны шалгалт»

`src/lib/contracts/ages.ts`. Is everybody on the line their age pays for? The trip's own ages decide (`ContractFares.bands`:
the fare's ages, then the trip's `age_rules`), on the departure day. A 13-year-old is an adult on most trips and a child on some.

- Ages come from the customer's passport photos (the fields read when the photo arrived, no new model call), the register
  numbers in the contract, and `childAges`, where staff type the age or birth date of a child without a passport.
- Most contracts name only the person who signs, so a child whose age nobody knows is asked about, never guessed.
- A disagreement is shown above the paper, beside the prices and in the send window, with a button that corrects the
  headcount. Nothing is corrected by itself. Only a headcount nobody has typed is filled, and only from passports.
- Trips priced by the child's height are not judged by age. Where the trip gives no ages the words are «байж магадгүй».
- `childAges` and `notTravelling` are saved with the contract and never printed.
- In «Чатаас бөглөх» the passports win over the chat when everybody's passport is there and the trip's ages are clear.

## «Чатаар илгээх»

`src/lib/contracts/send.ts`. A signed-in admin presses it, sees who gets it, and presses once more: the saved contract goes
to that Messenger customer as a PDF, then the payment message (edited in the settings; empty = only the PDF). Nothing else
in the code sends a contract.

- The PDF is made on the server (`pdf.ts`) from the same sheets and styles as the page (`ContractPages`, `paperCss.ts`),
  with a bundled font that has Times New Roman's widths. The consent tick is drawn, because no bundled font has one.
- What is sent is read from the database, so it is saved first. Every try is a row in `travel_contract_sends`; only one can
  run per contract, and sending it again has to be asked for.
- Facebook refuses a customer who has not written for 24 hours. Staff are told, and the payment message is not sent alone.
- It works in a chat a consultant has taken over, does not pause or release the bot, and is kept in the chat history as our
  side's message, which also stops the automatic follow-up messages.

Tests: `tests/contracts-send.test.ts` (pretend Facebook). Never try it on a real customer.

## «Чатаас бөглөх»

`src/lib/contracts/fill.ts` holds the rules, `fillRun.ts` loads the chat, passports and trips. One model call per press
(a second only when the first answer breaks a rule), at most 80 calls a day, counted in the database.

The model only points at things. A trip must be one it was given, a day one that trip leaves on, a price must stand in a
message the bot or staff wrote, a Cyrillic name must spell the passport's Latin one. Anything else is left out or marked
for staff. Register numbers are not sent to the model. Nothing is saved or sent to the customer by itself.

A website page a consultant pasted is shown to the model as the trip and day it opens; if the contract ends up on another
trip or day, staff are told. When several trips fit, none is chosen and their names are listed. A price only the customer
wrote is never used, but it is shown, because discounts are often agreed by phone.

A passport prints the register letters in Latin and U can be У, Ү or Ө, so staff choose between the readings, unless the
customer typed the number in Cyrillic. The signature block takes the first person's own number or none at all. A photo
read before December 2026 does not say which word is the surname; that is marked too, and one press swaps the two.

Tests: `tests/contracts-form.test.ts`, `contracts-fill.test.ts`, `contracts-store.test.ts` (no model, in-memory database).
