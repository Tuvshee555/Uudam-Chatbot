# Trip pictures in Messenger ("trip cards")

Owner, 2026-12-02: when the bot gives a customer a trip's website link, it sends the trip as pictures too. Older customers
do not open the link; pictures can be read in the chat and saved.

**Why not the poster.** Meta documents no "HD" option for pictures a bot sends (checked 2026-12-02; only file size limits:
8 MB by URL). One tall poster is shrunk until its text cannot be read. These are several 4:5 pictures (1620x2025) with
no text under 38 px on a 1080 px page, checked by eye at 540 px wide and JPEG quality 55.

**What is sent.** Cover (name, length, adult price, nearest dates) → prices and dates → the programme, two or three days
per picture. Usually 5-8 pictures. Prices and dates are the bot's own lines (`buildFareSection`), word for word; a trip
with no fare prints no price. A long day keeps its first sentences; nothing is rewritten by a model.

**When.** Facebook only, after a reply (or the bot's separate link message) that links exactly ONE open trip. The same
trip is not repeated within 24 hours unless the customer asks for photos or the programme.

**First ask without a link** (owner, 2026-12-03). An answer about one open, published trip that carries no link (a price,
dates, seats) is followed by one link message and the pictures, once ever per customer and trip. Never after a list of
trips, a hand-off, a booking or a payment reply, and never for a customer a consultant wrote to in the last 30 days. The
answer's own text does not change; the link is kept on the reply's row as a file attachment. The last picture carries the
reply's buttons again. A drawing that fails or takes over 25 s means no pictures; the text and link have already gone.

**Trip lists** (owner, 2026-12-11/13). A list of 2-10 trips is one short line («7 аялал байна 👇») plus ONE row of
swipeable cards (`listCovers.ts` `listAsCards`, `send.ts` `sendTripListCards`): the trip's own photo with nothing drawn
on it, «number. name», price, length and dates, and a «Дэлгэрэнгүй» button. Number chips sit under the cards. The full
text list is checked for facts as before and stored on the reply's row, but the customer does not get it twice; it is
sent as text only when Messenger refuses the cards or fewer than two trips have a photo. The photo is served by
`/api/trip-cards?list=N&id=...&v=photo-...` (`listPhoto.ts`, 1080x1080, no browser). `TRIP_LIST_PICTURES=off` goes back to
text lists alone.

**Button taps** reach the bot only when the page is subscribed to `messaging_postbacks`. `messengerSubscription.ts`
checks this once a day in production and subscribes the page again when it is missing (log: `messenger.page_subscription`).

**Style** (v3, 2026-12-13): full photo cover with a soft shade for the text, white pages, thin lines, names not in
capitals, small logo and phone at the foot. Changing the look: raise `TRIP_CARD_DESIGN` in `content.ts`.

| File | Does |
| --- | --- |
| `src/lib/tripCards/content.ts` | trip → text (pure) |
| `src/lib/tripCards/html.ts`, `render.ts` | page → JPEGs (headless Chromium, as the catalogue) |
| `src/lib/tripCards/store.ts` | `trip_card_images` in Neon, per brand and content hash |
| `src/pages/api/trip-cards.ts` | draws / serves the pictures |
| `src/lib/tripCards/send.ts` | decides and sends; records them on the reply's own conversation row |

**Photos.** A set drawn while a photo could not be fetched is drawn again after an hour, so photos come back by
themselves. Photos only fill room that is free; they never add a picture.

**Off switch.** `TRIP_CARDS=off` in Vercel, then redeploy. Outside production they are off unless `TRIP_CARDS=on`.
