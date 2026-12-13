# Trip pictures in Messenger ("trip cards")

Owner, 2026-12-02: when the bot gives a customer a trip's website link, it sends the trip as pictures too. Older customers
do not open the link; pictures can be read in the chat and saved.

**One page per trip** (owner, 2026-12-13: "only one page for each trip ... everything in one photo"). One 1440x2560
picture holds the name, the length, the price, every date still on sale with its price, the child's and the baby's price,
the programme (one line a day) and two phone numbers. Prices and dates are the bot's own lines (`onSaleFareGroups`,
`buildFarePriceLines`) from the customer-safe trip, never a second price table; a date at several prices (hotels, packages)
shows the lowest with «-өөс». A trip with no fare prints no price; a full one says «Суудал дүүрсэн» and nothing else about money.

**Style** (v5 = v4 drawn a third larger for sharper words, 2026-12-13; his words: "photo should be full picture ... text should be over the photo not specifically in
some white box"). The trip's photo fills the whole page and the words lie straight on it: no box, no panel, one typeface
(Manrope), the name and the price largest. Behind the words the photo's bright parts are brought down like an evening, so
white words reach 4.5:1 on the whitest sand and the photo is still seen (`photo.ts`). He disliked: dark panels, gold
figures, big stamps, words in capitals, a photo cut off half way. Changing the look: raise `TRIP_CARD_DESIGN` in `content.ts`.

**The photo** is staff's first one that is large enough for a whole page (about 430 of its own pixels across), else the
largest of the first five (`render.ts`). So a trip's picture is changed by changing its cover in the admin.

**When.** Facebook only, after a reply (or the bot's separate link message) that links exactly ONE open trip. The same
trip is not repeated within 24 hours unless the customer asks for photos or the programme, or picks the trip from a list (a tapped
number always brings that page; its link text is not repeated).

**First ask without a link** (owner, 2026-12-03). An answer about one open, published trip that carries no link (a price,
dates, seats) is followed by one link message and the page, once ever per customer and trip. Never after a list of
trips, a hand-off, a booking or a payment reply, and never for a customer a consultant wrote to in the last 30 days. The
answer's own text does not change; the link is kept on the reply's row as a file attachment. The page carries the
reply's buttons again. A drawing that fails or takes over 25 s means no picture; the text and link have already gone.

**Trip lists** (owner, 2026-12-11/13). A list of 2-10 trips is one short line («7 аялал байна. …👇») plus ONE album: each
trip's page with its number on it, and number buttons under it. Messenger shows only the middle square of each picture,
small, so the number, the name and the price stand there. `listPages.ts` finds the stored pages and draws at most two
missing ones while the customer waits. If more are missing, or Messenger refuses the album, the list goes as swipeable
cards (`listCovers.ts`, the trip's own photo with nothing drawn on it); if those fail too, as text. The text list is
checked for facts as before and kept on the reply's row. The number is put on the stored page when Messenger fetches it
(`/api/trip-cards?list=N&id=...&v=...`, `listNumber.ts`). `TRIP_LIST_PICTURES=off` goes back to text lists alone.

**Button taps** reach the bot only when the page is subscribed to `messaging_postbacks`. `messengerSubscription.ts`
checks this once a day in production and subscribes the page again when it is missing (log: `messenger.page_subscription`).

| File | Does |
| --- | --- |
| `src/lib/tripCards/content.ts` | trip → text (pure) |
| `src/lib/tripCards/html.ts` | the words of the page, as large as fits |
| `src/lib/tripCards/photo.ts` | the photo over the whole page, made ready for white words |
| `src/lib/tripCards/render.ts` | words (headless Chromium) + photo (sharp) -> one JPEG |
| `src/lib/tripCards/store.ts` | `trip_card_images` in Neon, per brand and content hash |
| `src/pages/api/trip-cards.ts` | draws / serves the pictures |
| `src/lib/tripCards/send.ts` | decides and sends; records them on the reply's own conversation row |

**Redrawn** when the trip's content changes: after a website sync, in the traffic sweep, and every morning for dates that
passed. A page drawn while no photo could be read is drawn again after an hour. Old pages stay 30 days for the admin's
conversation view.

**Off switch.** `TRIP_CARDS=off` in Vercel, then redeploy. Outside production they are off unless `TRIP_CARDS=on`.
