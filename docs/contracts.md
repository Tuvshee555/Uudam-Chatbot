# «Гэрээ» tab

The travel contract, written in the admin. It replaced a separate site (December 2026); nothing links to that site.

- **Wording** lives once, in `src/lib/contracts/text.ts`. The page, the PDF and the Word file are all made from it.
- **Our side** (company, signer, bank line, signature and stamp pictures, number prefix) is in the database, edited
  with the settings button in the tab. Never in the code: the repository is public.
- **Total** = people × price + «Нэмэх» − «Хасах», each once or per person (infants not counted). Clause 3.1 prints every part.
- **Number**: the newest contract's number plus one, skipping numbers in use. A new prefix starts again at 1.
- **PDF** is the browser's own print of `ContractPrintCopy`: always 3 A4 sheets; long names make the letters smaller.
- **Deleting** only hides a contract (`deleted_at`).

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
