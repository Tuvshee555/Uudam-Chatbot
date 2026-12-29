# Chatbot follow-ups (prioritised)

Open customer-experience failures confirmed by conversation replay. Each one stays open, and visible in
the test suite where possible, until a journey proves it fixed. Evidence: `docs/chatbot-forensic-audit.md`,
`docs/chatbot-conversation-quality.md`.

## Every day: the «Өдрийн шалгалт» card (2026-12-23)

Admin → «Тойм» lists, for today and each of the six days before, the questions the bot left unanswered and the messages that
were received but never handled (`dailyCheck.ts`, rules only, no model, read-only). The same question from several people is
one line, most people first; the admin's own answer is beside it and is the right one (owner: she is always right). Start a
chat review from this list. Chats a person holds are left out.

## 2026-12-28 — the whole week 12-21 .. 12-28 (`tests/review-1228-journeys.test.ts`, `tests/trip-cards.test.ts`)

Fixed, each with a journey that fails without the fix:
- Phone spellings («hvn», «hvvhed», «авий», «Une ged be», «12сарийн29») are written out for the rules only
  (`customerSpelling.ts`); the history and the lead keep what the customer typed.
- «Энэ аялалыг сонирхож байна», «Мэдээлэл» with a trip in hand; «ямар аялал» + a day beside a trip in hand; a country asked
  with no city (`countryAsk.ts`); a place typed as two words; an open trip that an ended look-alike replaced.
- A day's trips are a numbered list everywhere, so «2», «буцах хугацаа» and a weekday that does not suit (`weekdayWish.ts`)
  are answered. Without trip pictures (Instagram) the rows were bullets nobody remembered (`numberedTripRows`).
- A cancelled or full day is said with the nearest open days that have room, and is no longer the chosen day.
- A phone number typed while waiting for a consultant is taken.
- Two trips' pages never show the same photo (`tripCards/pagePhotos.ts`).
- Warmer wording for the which-trip question, booking steps and phone confirmation (owner: "texting like a robot"); the
  which-trip question asked twice in a row gives the departures page instead of repeating itself.
- `/api/cron/messenger-health` no longer calls a page dead because its token may not read the subscription (348 false alarms
  in three weeks). A refused Instagram login is shown in its answer (`instagram`) and never fails the run: the owner left
  Instagram out until Meta's App Review (12-28). The bot has never answered an ordinary customer there: 5 people wrote on
  12-27 and 12-28, none got a reply from it. Before turning it on: the App Review, then connect the page again in the hub.

Left to staff on purpose: «… хийхгүй бол хямдрах уу», somebody leaving the group on the way, bare numbers with no list.

## 2026-12-28 — ad buttons, ads that lost their trip, chats Meta's greeting took (`tests/review-1224-journeys.test.ts`, `tests/ad-trips.test.ts`)

- «Шинжилгээний жагсаалт» went to staff in silence. A check-up trip whose description holds the list is answered with the
  tests (`checkupTests.ts`); without a list the customer gets the trips and that a consultant sends it, and staff get a lead.
- An ad whose printed day was cancelled or changed its fare turned into a list of trips. It keeps the trip its earlier
  clicks were matched to while that trip still departs (`tripsOfAd`, `by: "earlier"`); staff, picture and title win.
- Meta's own «Hi …! Please let us know how we can help you.» was read as a consultant and silenced the chat. It is a notice
  now, and a chat held by nothing but Meta's text goes back to the bot at the customer's next message.
- A question written in an ad arrives with the code `custom_question_N`: its text is read, not the code.

## 2026-12-27 — the chats of 12-24 .. 12-27 (`tests/review-1227-journeys.test.ts`)

Fixed, each with a journey:
- «… аяллын талаарх мэдээлэл» got silence: «талаар» ("about") was found in the middle of an ended trip's city and read as a
  place we do not have. An ended trip's word now has to BEGIN with the typed word (`placeCoverage.ts`).
- Short days («27 ni», «2 sar 4-nii», «30d») and a day beside programme / price / timetable words; «оны өмнө» / «оны дараа».
- «Хэзээ ирэх вэ» with a typed day, with no day, or with no trip in hand; weekly trips' days of return were refused by the
  final checker (`withoutVerifiedReturnDays`).
- A place trips only change planes in, and a place nothing flies to: said before the list (`placeOffer.ts`).
- «4-н хотын», «Хэд хонох вэ» under a list, ages typed after the party.
- After «Хүнтэй холбогдох» trip questions are answered until staff write their first reply (`waitingCustomer.ts`, Facebook).

Open: a fare statement typed in Latin («Tom xvn … xvvxed … yu») stays with staff.

## 2026-12-19 — which ad a customer came from, and the chats of 12-16 .. 12-19 (`tests/review-1219-journeys.test.ts`, `tests/ad-trips.test.ts`)

Meta names the ad on the first event (id, cut-off title, post id, picture); its post text is not readable with our
permissions. What the picture prints is now read ONCE per ad (Haiku, three tries, 25 a day for all instances) and kept
in `travel_ads` (`adStore.ts`). Plain code compares its place, days and fares with the trips (`adTrips.ts`) on every click.

- Order: trips staff set for the ad, then the picture, the title, the kind of trip advertised (`tripsOfAd`).
- The ad's trips are kept beside the chat for six hours (`adContext.ts`), never as a selected trip. They answer only a
  message that names no trip, place or kind: «Аяллын хөтөлбөр», «Une», «medeelel», «3», «энэ аялал…», a first «Hi».
- Admin: «Тойм» → «Аль зараас ирсэн бэ» (people per ad, phones left, matched trips, change them, old-price warning);
  a conversation shows the ad its customer opened.

Also fixed, each with a journey:
- After «Та … чиглэлийг асууж байна уу?» a number picked from the search order, not from the list as shown: another
  trip was answered.
- Day-only questions («12/23d suudal bga u», «1/14 nii ayalal», «12.25-наас»), «14 нөөс өмнө», «1.3 irheer» with no trip
  in hand, «Хэдэнд монголд ирэх вэ», a second row number after a pick, «Аяллын хөтөлбөр» under a list (each trip's page).
- A first message that is only a number, with nothing to explain it, is asked where the customer wants to go.
- Fares read back to be confirmed, «Нэг хүний хэд билээ», two places at once, «Хаягаа явуулаарай», letters in the wrong order.
- One ad click was logged twice (Meta reports it twice).

Free replay of the same chats (139 people, 292 messages, no model): silent 73 → 47 before the last round of fixes.

Open:
- The always-on video ad of the second brand often opens with a lone «3»; nothing Meta sends says what it stands for.
- A departure and a return day together («12.26 yavaad 1.3 irheer») go to staff when no trip fits both.
- `npm run qa:live` was not run: the OpenAI balance it uses is empty on purpose.

## 2026-12-22 — every timed follow-up message removed

Owner: texts sent some time after a customer went quiet are not good, remove them completely. Gone: the one question after
30 minutes (since 2026-11-12), the series of up to three messages (since 2026-12-18) and the message after a silent «Get
Started» (since 2026-11-14), with their admin card, settings, log and scheduled job. The bot now only answers. The question
it asks inside an answer stays (`nextQuestion.ts`). `tests/no-follow-up-journeys.test.ts` holds it: a silent customer gets
nothing all day, even with the old switches still in the settings.

- The five-minute GitHub job is now `keep-warm.yml`: it only keeps the AI cache from expiring and writes to nobody.
- The old columns of `travel_senders` and the table `travel_follow_up_series_log` are no longer used; they were left in
  the production database.
- The daily reminder (Bot tab) is a separate feature and is switched off there.

## 2026-12-18 — real chats 12-16 .. 12-18 (journeys in `tests/review-1218-journeys.test.ts`)

Fixed (each with a journey that fails without it):
- A date with a saved price was denied because the trip's plain date list stopped before it.
- A return day («… irheer») is answered with the departure that gets back then, not read as a leaving day.
- «…-аас нисэх үү» and «how big is the group» go to staff instead of getting a price or a list.
- A bare «shuud» means direct flight, not a sold-out trip with that word in its name.
- A place typed another way than the data has it is asked about («Та … чиглэлийг асууж байна уу?») instead of silence.
- Website: a date's price box could hold a dearer hotel's price; the nightly job now requeues any trip whose website prices drifted.
- Child age ranges are not dates; several day lists of two months, «3н том хүн», programme typos and «only the ticket» in Latin are read.

Open (silent with a staff lead):
- A leaving day and a return day typed together under a numbered list.
- A list pick with a date after it does not keep the date.

## 2026-12-15 — real chats 12-12 .. 12-15 (journeys in `tests/review-1215-journeys.test.ts`)

Fixed (each with a test that fails without it):
- A catalogue hotel written only as «5* буудал» counted as named whenever a customer typed «буудал», so «the hotel of this trip?» got silence.
- «6 bolon 2 yugaaraa yalgaatai» under a numbered list compared two other rows. The numbers are now the rows; a row the list does not have is compared with nothing. Dates and food are written for a person, not «2026-12-16» and «Тийм».
- Loan, app and instalment questions were answered with a price or a seat line. They now get the saved loan answer; payment terms («төлбөрийн нөхцөл», «яаж төлөх») go to staff.
- «Байгууллагаас 3 хүн» sent the group catalogue: under ten people is an ordinary party.
- A dotted date range («2.6-2.12») was read as picking row 2; and a list under a date range quoted each trip's cheapest fare beside a dearer date, so the reply checker held the whole list back.
- «12-25-1-3», «он гараад», «2 сарын цагаан», «бхгүй юу» are read. A range or month under a short list also covers the trips it did not show.
- «2 хүн явах юм» under the short list gets the one-line re-ask, not the same rows again.
- A quoted price («1290000 нь нислэгтэй үнэ үү») no longer gets the direct-flight list.
- A model reply that corrected itself («Зассан хариу:») sent both drafts; only the corrected one goes now.

Open:
- The model-only understanding (misspelt places such as «haynaan», «Beitnam») is silent whenever the AI provider is out of credit.
- «1/9s naana» (anything before a date) still goes to staff.

## 2026-12-14 — trip pages not arriving (test in `tests/trip-cards.test.ts`, journey in `tests/trip-cards-journeys.test.ts`)

Facebook refused or timed out on pictures between 04:10 and 06:06 UTC; the same pages uploaded normally later, and no code had changed.
- Fixed: a single page Facebook refuses goes again as a file handed to it, then as the trip's photo card. Two customers had got the link with no picture.
- Fixed: Facebook's own reason (`metaCode`, `metaSubcode`, `metaMessage`) is in every picture warning of the log. It was dropped, so the reason for that morning is unknown.
- Open: after a timeout nothing more is sent, because the picture may have arrived; a list then goes as text.

## 2026-12-13 — 21 days of hand-off leads read for what the bot left unanswered (journeys in `tests/review-1213-journeys.test.ts`, `tests/trip-request.test.ts`)

Fixed (each with a test that fails without it):
- A question staff saved an answer to (Settings → «Түгээмэл асуулт (FAQ)») is answered word for word with no model call when the customer's message is that question letter for letter (`savedAnswers.ts`). Facebook's suggested-question buttons arrive that way: one such button about paying by loan got silence 9 times in three days. A saved question under four words never takes a message.
- «2» typed after the bot asked «Аль аялал вэ?» under its own numbered list got silence: the list was forgotten when the message before it was read as "no trip meant". The list is kept while the bot is asking which trip.
- Families written as «8 nas ohin / 12 nas ohin / 2 tom hun», «2 том хүн, 14 настай охин, 9 настай хүү», «14,7,2 настай хүүхдүүд», «2 том хүн 6,9 настай хүүхэд» were left unread (silence + lead): a girl or boy after an age is a traveller of their own, and a comma list of whole ages is a list (`parsePassengerText`). «1,5 настай», «3,5 настай» and an adult's own age are still never guessed.
- «том хүн 3 хүүхэд 2» was priced as three children and no adult (the count was given to the next word); counts written after their words are now read where they stand.
- A party message with «охин», «хүү», «ба» needs no model call under a chosen trip.

Open:
- Seven customers' FIRST message was a bare «3» or «2» (mostly the second brand, 12-11/12-12): some Facebook auto-message or ad offers numbered choices the bot cannot see. Needs the page's automated messages checked by the owner.
- «Хүүхдийн насны хязгаар ямар байна вэ?» (a suggested-question button) with no trip in the conversation has no saved answer; staff can save one.
- «4» after an unnumbered date list ending «Өөр 4 сонголт бий», and «3» after «Захиалах бол утасны дугаараа үлдээгээрэй» (probably a party size) still go to staff.

## 2026-12-11 — real chats 12-06 .. 12-11 (journeys in `tests/review-1211-journeys.test.ts`)

Fixed (each with a journey that fails without it):
- Fare tables with «Хүүхэд-ортой» / «Хүүхэд-оргүй» (hyphen) read as one child with two prices → whole trip a contradiction, no price, a pick got silence (passengerCondition.ts).
- Infant age «2 ой хүрээгүй» not read → every date an invalid age band, no price (tripOffers.ts ageBand).
- «Танайх», «хавьд», misspelt imperatives («өнөөрэй») counted as places → an unknown country was missed and other countries' trips listed (placeLikeTokens.ts).
- A trip titled «…дамжин / …-ээр дамжих» saved as direct_flight was offered as a direct flight (tripIsDirectFlight).
- «үнийн санал» matched a four-letter place sound («Сана…») and pulled that destination's trips into a Thailand/Vietnam list (queryPlaceWords: under five letters only a case ending may follow).
- «20 хүн» under a list re-sent the list; now the group line + a staff lead.
- On a chosen trip of one destination, «шууд нислэгтэй аялал байна уу» listed the whole catalogue; now that destination's trips of the kind (only when the chosen trip is not of that kind).
- Latin party words («huhd», «hvvhed», «nyrai», «nyalh», «3tom hun») dropped the child/infant; a «total» was adults only (canonicalPartyWords).
- A day with no month («29 30 ны аялахын хөтөлбөр», «30нд явах аялал») was not a date → silence; now the next such day(s) (travelDates `bareDaysOfMonth`). «хөтөлбөр» (programme) matched the payment word «төлбөр» in four places — a programme ask was treated as a price/payment question.
- After a date answer listing trips, the next question asked «хэдэн сард?» (the month just given); it now asks which of the listed trips.

Open (not code):
- Magnai bot: new Meta app 1453866156419041 on the owner's account (12-11), published Live; customer messages reach the webhook again from 10:29 UTC 12-11.
- 97 of the silences were staff takeover (operator_reply); 18 customer messages came 24 h+ after staff last wrote and 7 were never answered by anyone. Mute policy is the owner's call.

## 2026-12-09 — every real chat 12-02 .. 12-09 (139 conversations, 226 bot replies; journeys in `tests/review-1209-journeys.test.ts`)
Tooling: `uudam-eval/audit-1209/` (db-only export, `build.mjs` transcripts, three reviewers, replay on the 12-09 catalogue).
**Fixed:**
- «2 том хүн» under a fare card was silent: another trip's price row labelled «Том хүн» became a PACKAGE name, and the customer's words chose it (`priceRowPackageLabel`).
- «12.30-ны орой» (evening of 12/30) switched to the «…оройн зоогтой» trip: «орой» is now a generic route word (exact word only).
- A date the chosen trip does not leave on («12/23 гарах байна уу?») was answered with the right «not on 12/23, nearest 1/9, same direction: …» and then thrown away by the reply checker, which read the heading «12 сарын 23-нд ижил чиглэлд:» as a 12/23 departure of the trip above it.
- «12sariin 26 hoish» («from the 26th on») was read as the single day 26.
**Fixed in the second pass (same journeys file):**
- A list that cannot show every trip shows the soonest-leaving ones (`soonestFirst`): «Хайнан аялал» showed 12/29, 1/9, 1/20 and hid the 12/23 .. 12/27 trips.
- A shortened list now remembers the trips it hid (`clarificationState.hiddenTripIds`, never numbered): a date or month typed under it finds a hidden trip leaving then (the 12-06 Bangkok 1/7 case), and «uur songt harii» / «өөр сонголт байна уу» shows them.
- «Ветнам натранг … 12.28-1.6» was silent: the country matched another city's trip, which alone left in the window, was chosen and held back. Trips that hold every place typed (in the name, or in their own summary) are the ones asked about.
- An ad naming a destination of several trips («ӨВЛӨӨС ЗУН РУУ — ХАЙНАН …») chose none, so Meta's price button «Аяллын үнийг түрээслэх боломжтой юу?» (ten chats) was silent and «Can you tell me more about your ad?» got «Which trip?». The ad's trips are kept as a not-yet-shown list and listed with fares; «Can I learn more about your business?» counts as an ad prefill.
- «Том хүний үнэ 4,290,000₮ байхад нярайны үнэ …» picks the trip that sells that adult fare among the trips in scope (list on screen or the ad's trips), never across the catalogue: that ad's price had gone up and a trip to another country sold the same amount.
**Still open:**
- The Magnai page token is refused again since 12-06 (code 190/464, not a confirmed user): the Magnai bot receives nothing; see the memory note.
- «end suudal baiga yu» right after a customer's PHOTO of a trip (staff answered with a Bali link): the bot cannot read a customer's photo, so it re-sent the earlier list. Needs image reading of customer screenshots.
- A Mongolian reply to an English ad button is kept: the senders are Mongolian customers with Facebook in English; only a free-typed English question gets an English «Which trip?».

## 2026-12-06 — two live chats (journeys in `tests/review-1205-journeys.test.ts`)
**Fixed:**
- «Хайнан аялал хэдэн өдрийн вэ?» listed the trips with price and dates but no length: «өдрийн» / «шөнийн» (the vowel
  drops before the ending) were not read as «өдөр» / «шөнө», so no listed trip carried its «⏳ N өдөр» line.
- «Bangkok» (list) then «1-7 hutulburtei ayalal» got no reply at all: «хөтөлбөртэй» was read as the choice of a
  «Хөтөлбөртэй» package, the trip sells none, and the question went to staff. Now only a trip that sells packages treats
  it as a choice (a request for the programme-FREE variant of a trip that has none still goes to staff).
**Fixed 12-09 (hiddenTripIds):**
- A list that shows 3 trips and says «Өөр 3 сонголт бий» remembered only the 3 shown (`displayedClarificationTrips`, on
  purpose: hidden rows must not shift a number). A date typed under it is matched against those 3 only, so a hidden trip
  leaving that day is never offered (1/7 Bangkok: two trips leave, one was answered). Needs the hidden ids kept apart.

## Review of every real chat, 2026-11-25 .. 12-05 (80 conversations, 446 customer messages, 155 bot replies judged)
Three reviewers read every thread (83 replies good, 72 bad); each failure was replayed on 12-05 code with the live
catalogue (mocked model). Tooling: `uudam-eval/audit-1205/` (exports, `make-scen.mjs`, replays).
**Fixed (journeys in `tests/review-1205-journeys.test.ts`, run by the conversation gate):**
- A date picked from the bot's own list — «12 23», «12 30bnu», «10nd», «28нд» under a numbered trip list — got the same
  list again (one chat five times): the «Гарах өдрүүд: … Аль өдөр нь танд тохирох вэ?» wording and month-day answers
  were not read, nor a new date one reply after the list.
- A trip sold at several hotels/packages on a date was listed with no price: now its lowest real fare «…₮-аас».
- A trip saved with no transport type was left out of «shuud nisleg» answers though its day 1 flies from UB (the 12/22
  Shanghai date was skipped for dates two weeks off).
- «миний» (my) matched «МИНИ» (Mini Avatar): a Shanghai question got that trip's dates.
- A title with a glued date note («…аялал-1 сарын 4») kept its note for matching: «Bali … 12 sarin» picked that one
  trip and said "not in December" though another Bali trip leaves 12/16, 12/23.
- A connecting-flight trip was answered «Шууд нислэгтэй аялал.»; now «Дамжин нислэгтэй аялал (шууд нислэг биш).»
- «dan tiiz» / «Dan nisleg zardag uu» (ticket only) got a trip's date list instead of going to staff.
**Still open:**
- «Хөх хот руу аялал байгаа юу» is silent + lead: 13 trips carry Хөх хот (mostly as a stop), so the matcher drops it.
- An answer the bot cannot read («2 tok hun», «Oo zaza») after a date answer repeats the same card each time.
- «Шинэ жил гарах үед тусгай хөтөлбөр байгаа юу» re-sent the trip card instead of the program's New Year evening.
- A Macau question from a family showed only the company-group trip, not the weekly Shenzhen–HK–Zhuhai–Macau one.
- Staff-muted chats: 195 of 446 customer messages; a paid customer's question went unanswered past their departure,
  two payment proofs 4–8 days unacknowledged (T0052, T0004, T0005 in the review).
- Staff told a customer a Sanya December date was full while the website still showed it open (seat states again).

## Review of every real chat, 2026-11-08 .. 11-18 (192 conversations, 890 customer messages)
Five reviewers read every thread; each failure on current code was replayed on the live catalogue (mocked model).
**Fixed (journeys in `tests/review-1118-journeys.test.ts`, `staff-takeover-journeys` 15b):**
- Meta's welcome greeting in the same second as its "replied to your automated welcome message" notice muted the
  bot for returning customers (5 live; some never answered).
- A destination list was refused by the bot's own fact checker whenever it held a trip whose title carries a dated
  note: "Хайнаны аялал бна уу", a bare "Хайнань", "… үнэ хэд вэ 12.25 ноос" got silence and a lead.
- "12/30 ямар үнэтэй бна" read as a price complaint ("Төсөв хэд вэ?").
- "10 хүн 1 сард" read as 10/1; "1-р сарын 5- наас хойш", "1/10 naas", "12-20ноос", "12.1с" read as one day.
- A full trip carrying a destination alias ("Hainan") named by every "hainan …" message, "1/10" matched inside
  "…-11-10", and full dates next to copied-year cancelled rows read as "идэвхгүй".
- "suudal bga yu" (Latin) was no seats question; an open date with no seat count now says the consultant confirms it.
- "Натранг" for "НА ТРАНГ"; "16нд" under the bot's own date question.
**Still open:**
- Staff-muted chats (owner rule 2026-10-31: until «Ботод буцаах»): 357 of 890 customer messages were muted; staff
  answer fast (median 2 min) but 18 chats got no reply at all, several 2–10 days after the last staff message.
- Two office addresses: the bot's contact reply and Meta's saved reply give different ones (data, owner to decide).
- "бээжингээр дамжаад" (via) does not reach the "ДАМЖИН НИСЛЭГТЭЙ" trip; a party size after a date question repeats
  the question; the follow-up asks the party before a trip is chosen; "Каталогийг одоо шинэчилж байна" wording; an
  English-speaking partner is told "Зөвхөн монголоор"; a same-day departure is offered in the evening.
- Seat states are not kept by staff: dates staff call full are still marked open in the data.
- The date guard does not read "📅 2/25"-style lines (a model reply could print an invented short date).

## P0-1 — OpenAI balance exhausted — RESTORED; safeguards on branch `fix/ai-billing-safeguards`
From about 07:43 UTC on 2026-10-30, every OpenAI call failed with 429 `credits_exhausted` (production logs
tagged f441aaf). Deterministic paths still answered; every AI-dependent turn ended in silence plus a staff
lead. Live replays run on the same key that day helped drain it. The balance was restored by 08:02 UTC
(Messenger webhook AI calls succeeded again; one controlled demo test at 08:09 succeeded on all models).
**Safeguards:** mocked CI, opted-in and capped evaluation runs (one at a time, never against the
production site), spend tracking per environment with a daily budget warning in the admin system check,
an outage notice to the customer instead of silence, and an `ai_outage` critical issue on the admin
dashboard. The owner chose to keep one OpenAI key for production and testing.
**No realtime staff alert (owner, 2026-11-04):** leads and outages live in the admin Leads tab and
system check only; the Telegram / Messenger staff-ping system was removed.

## P1-0 — Latin-script month words — FIXED (deployed 2026-10-30)
Production 2026-10-30: "<place> aylal neg sariin eheer sonirhoj bb" (early January, Latin script) got
December dates; "neg sard" got silence. Months written as Latin number words (neg, hoyor, gurav …) were
not read, and "neg" counted as a possible new destination. The fix reads them like digits and names a trip
new to the conversation. Journey `a month written as a Latin number word…` fails without it.

## P1-1 — Multi-constraint family opening (Oct 24 shape) — FIXED (2026-10-30)

**Now.** One trip named: the reply names it, gives the departures in the asked window (or, when
none, says so and gives the nearest three), the fares for the children, the programme, the hotel
names the data holds, then asks the one missing fact (how many adults). "6 болон 2 насны" ages and
"хавьцаа/орчим" (a week either side) are read. Villa/resort is never inferred: the reply says the
preference went to an advisor and a staff lead carries it (the line is dropped if the lead fails).
A list (no trip named) is answered the same way once the customer picks a trip. Live replay of the
real Oct 24 message and three related shapes: every part answered, 0 fact issues. Journeys: `a
family's multi-part opening…`, `a month asked right after a 'not then' list…` (both fail without
the fix). Also fixed: two children at one fare printed as one "x 1" line while the total counted both.
**Still not possible:** answering villa/resort from data (no lodging-type field; add one to the trip
schema and admin if the owner wants it answered automatically). Several trips named with no departure
in the window still get only "not then, these depart on …".

**Conversation shape.** First message: a family with children of given ages, a flexible date ("around
<month> <day>"), a destination, a lodging preference (villa / resort) and "send the programme if you have
one".

**Behaviour before the fix (live replay, production ad89535).** The reply says no departure on that date,
lists the destination's other departure dates and writes a staff lead. The children's ages, the
lodging preference and the programme request are ignored. No wrong fact is stated.

**Impact.** Typical of high-value family enquiries. The customer has to ask again or wait for staff,
and the bot looks inattentive, which is the pattern behind customers dropping off.

**Root cause.**
1. One opening message carries several requests, but the reply pipeline picks one branch (the
   date-availability answer) and returns.
2. The catalogue has no structured lodging-type field, so villa/resort cannot be answered from data.
3. The programme request is only served when it is the main topic.

**Proposed fix (in order).**
1. Answer every supported part in one reply: departures nearest the requested date (before and after),
   the fares for the stated party (children by age), and the programme link or PDF when one exists.
2. For lodging type, say plainly what the data holds (the trip's hotel name and stars) without
   inferring villa/resort, and add the preference to the staff lead.
3. Add a lodging-type field to the trip schema and admin, if the owner wants it answered automatically.

**Done when.** The `test.todo` in `tests/conversation-journeys.test.ts` becomes a passing journey,
`npm run qa:live` includes the shape (`family_opening_multi_constraint`) with every constraint addressed,
and there are 0 fact issues.

## P1-2 — Booked customer's follow-up gets silence — FIXED (2026-10-30)
**Root cause.** After a booking with a phone the bot pauses itself for 3 days (`booked_customer`), and
every paused message was stored and dropped: no reply, and nothing on the lead, so with no alert channel
nobody saw it. Before 661c6bd (2026-10-25) paused messages were not even stored.
**Now.** The bot's own booking pause: one reply built from the lead record (request received, trip,
masked phone, what staff marked: not yet contacted / called without answer / handling), never a
confirmation or a call time; later messages are only recorded. A consultant's pause (manual, or a staff
reply seen in the thread): no bot message. In both cases the question is appended to the customer's
lead, which goes back to unread in the Leads tab (staff are pinged when a channel is configured).
Journeys: `booking intent then a phone…`, `a booked customer hears what staff recorded…`, `during a human
takeover…`.
**Since 2026-10-30 (takeover rebuild, Facebook).** A customer waiting for a consultant keeps getting
answers: a status question gets the lead's status (a repeat gets one "nothing new" line, then nothing),
any other question is answered as usual and added to the lead. Only a consultant silences the bot
(P1-5). Instagram has no thread check, so it keeps the behaviour above.

## P1-5 — The bot talked over consultants replying from a computer — FIXED (2026-10-30)
**Evidence (production threads of 60 customers, takeover diagnostics).** A consultant on the phone app
is tagged `source:mobile` (341 messages). The bot, a consultant in Business Suite on a computer and
Meta's automations are all `source:web`, so the old rule (only `source:mobile` counts) never saw a
desktop consultant. Meta's `message_echoes` webhook would say who sent each message, but the page token
holds only `pages_messaging` and `public_profile`: no `pages_manage_metadata`, so that subscription was
never delivered — no echo has ever reached the webhook (correction 2026-10-31: the 250 admin-message rows
of 2026-08-01 were written in 4 minutes by `scripts/backfill-admin-tone-samples.ts`, a backfill, not live
echoes). The token's data access expired 2026-09-10.
**Now (`staffTakeover.ts`).** The bot records the id Meta returns for every message it sends
(`travel_outbound_messages`). In the thread, its own messages are known by that id (or by a reply it
stored at that moment); `source:mobile` is a consultant; any other `source:web` Page message is a consultant
on a computer, except Meta's automations and inbox notices (within 20 s of the customer, or a notice
text). Messages from before the ids were recorded count as before. A consultant's message silences the
bot for three days from that message. A thread that cannot be read (timeout, permission, API error,
incomplete) is never taken as "no consultant": where staff may own the conversation (a consultant replied
in the last week, an assigned lead, an open request from the last three days) the message waits for
staff on the lead; anyone else is answered as usual. The Leads tab has "Би хариулна" (stop the bot for this
customer) and "Ботод буцаах" (hand it back). Graph calls use one version (v25.0, what Meta was already
serving for the pinned v19.0).
Journeys: `tests/staff-takeover-journeys.test.ts` (14 cases; 2, 9, 10–12 and 14 fail without the fix).
**Hotfix 2026-10-31 (5762088).** Live 2026-10-30 22:37 UTC a brand-new customer's first message got
silence: Meta's automated welcome greeting, sent just before it, was read as a desktop consultant (the
rule became active at 20:05 UTC with the first recorded outbound id). Now the conversation's opening run
(a thread read from its start, before the customer's first message and before any Page message that is not
an automation) is Meta's; `source:mobile` is checked before the stored-reply match; an image (no text)
matches a stored bot reply only if that reply carried an attachment. The affected customer's wrong pause
was cleared after `/api/admin/takeover-diagnostics?sender_id=` showed no consultant in the thread.
Journeys 15–16 fail without it. **Still open (owner decision):** a desktop consultant replying within 20 s
of the customer is read as Meta's automation; a Meta automation more than 20 s after the customer (or a bot
message whose id was not recorded and that has no stored copy) is read as a consultant.
**Owner action for the strongest signal.** The Meta-app migration (`docs/meta-app-migration.md`) connects a
new app the owner controls with `pages_manage_metadata` and subscribes it to `message_echoes`; echoes then
name the sending app on every Page message.
**Echo takeover (2026-10-31).** Echoes now reach the webhook. Real ones proved that consultants on the
phone and Meta's automations share one app id (Meta's inbox app), so an echo pauses the customer only
when Meta's record of that exact message proves a consultant (`echoObserver.ts verifyHumanEcho`, evidence
in `docs/meta-app-migration.md`). A reply the bot is still composing when the consultant writes is
refused at send time (`takeoverGuard.ts`), the 12-hour reminder skips conversations a consultant
answered, and the Messenger menu carries «Хүнтэй холбогдох» (`scripts/messenger-menu.ts`). Journeys:
`tests/human-takeover-journeys.test.ts`.
**Ownership until release (owner, 2026-10-31).** A consultant's take-over (`operator_reply`) and
"Би хариулна"/«Гараар» (`manual`) no longer end after three days: they hold until staff press
«Ботод буцаах» (stored as a far-future expiry, `UNTIL_RELEASED_AT`; timed pauses keep their time). The
45 conversations held at the switch were re-verified against Meta's threads and moved over (one false
take-over — Meta's welcome burst — was released instead). Every customer message while held still
reaches staff as a lead follow-up in the admin Leads tab (there is no realtime staff alert).
**After two quiet days a NEW trip question goes to the bot (owner, 2026-12-29).** `returningCustomer.ts`, for `operator_reply`
on Facebook only: no staff message for 48 h (stored rows, `paused_at` and Meta's thread read at that moment), no contract,
register row, payment, passport, booking request or complaint, no bank account / contract / ticket talk in the chat, nothing
for a person since the last staff message, and a message that names a trip, place, day or asks for the list by itself. Rules
only, no model; every doubt keeps the hold. A new staff message takes the chat back at once. `manual` still holds until
release. Checked on every message of six months of staff-held chats: 39 late messages pass, all of them trip questions.
**OPEN — desktop consultant within 20 s.** Meta tags a consultant on a computer and its own automations
alike; a desktop consultant's FIRST reply within 20 s of the customer's message reads as an automation,
so the bot may answer the customer's next message once (`test.todo`). 14 days of threads held no
desktop consultant at all (1,261 phone replies, which are never affected), and the live desktop test is
pending. If desktop use grows, the fix is a memory of Meta's automation texts (the same text sent to
many customers), which would let a unique message within 20 s count as a person.

## P1-6 — Messages with no trip in them were forced through the trip pipeline — FIXED on branch `fix/understanding-need` (not deployed)
Real shapes (2026-10-31 .. 2026-11-05): an organisation of 50-60 got "the system is down" (credit outage) or a
per-person fare card; "organisation of 40-45, any discount?" got an invented "Тийм, тусгай хямдрал"; "barter?"
re-sent a trip list; a ticket-only wish or a border pick-up with a place word got a trip list or an itinerary; a long
thank-you naming "хөтөлбөр" / "санал" got a programme; "ok" under a price got "Ямар аялал сонирхож байна?";
"захиалгаа цуцлах боломжтой юу" got "Утасны дугаараа бичнэ үү." and no lead.
**Now.** `messageNeed.ts` names the need from the customer's own words BEFORE any trip is looked up
(social, business_group, commercial_policy, transport_only, existing_booking, complaint) and `needDispatch.ts`
acts on it with no model call: thanks / praise get one warm line, an acknowledgement is silent; a group or
organisation gets a typed lead (`[need:business_group]`, head count, destination words, month, the customer's
words; an open lead gets the new message appended) and ONE reply made only of the company's published custom-trip
wording plus ONE question (the "passed to the consultant" sentence only when the lead was really saved);
barter / contract / instalments and ticket-only or pick-up wishes are a typed lead and silence; a booking
question is never the collector's phone ask. Owner-entered discount policies, offers and FAQ make the commercial gate
step aside so the model can answer from them; a reply that states a discount, group price, barter or contract the data does
not hold becomes REFER (`guardInventedCommercialClaims`). Journeys: `tests/understanding-need-journeys.test.ts`.
**Measured on real traffic (read-only, `scripts/replay-needs.ts`, 2026-11-07):** of 1,760 distinct customer texts of the
last 60 days the gate names 66 (3.8%): 28 group / organisation / custom-route, 8 barter / invoice / instalments, 4 ticket-only or
pick-up or hotel-only, 15 thanks, 11 acknowledgements, 0 booking questions, 0 complaints. The first pass wrongly took another
agency's company, a pasted advertisement and a 565-character thank-you for groups; those are fixed and have tests.
**Rollout knob:** `NEED_MODEL` = `observe` (default; the understanding call's own `need` is only logged as
`webhook.need_observed`, no behaviour change), `enforce` (a validated model need acts like a rule need), `off`.
Compare `webhook.need_observed.agreesWithRule` in the admin logs for several days before choosing `enforce`.
**Still open:** `demo.ts` does not mirror the gate (a tester sees the old answers); the booking-collector start
still answers "how do I book?"; destination-free weather and the constraint ledger (month / party carried across a
trip switch) are separate work.

## P1-3 — Test traffic in the production conversation table — MITIGATED (2026-10-30)
`demo:` sessions (87% of rows) are written beside real customers. Every analytics and quality query on
conversations excludes `demo:` senders, the Leads tab does too, and the demo path writes no leads
(0 `demo:` leads in production). Still open: storing test sessions separately.

## P1-4 — "Universal bagtsan vne" answered without the price — FIXED (2026-10-30)
**Root cause.** With the model available the request is read correctly (live replay: all six phrasings,
also after another Beijing tour, give the Universal trip's fares, 0 fact issues). Without it (the credit
outage) the keyword reader decides, and it took "vne" (ү typed as v) for no price word and let
"bagtsan"/"included" drop the price topic, so only the inclusions were sent.
**Now.** "vne" reads as үнэ and "<feature> багтсан/included үнэ/price" asks the price. Journey `a price
asked by the attraction a trip includes…` runs each phrasing with the model and with it unavailable.

## P2-1 — Fare question under a fresh multi-trip list — FIXED (2026-10-30)
"хүүхдийн үнэ" ("child price?") right after a new list got "Аль аялал вэ?" instead of the child fare of the
listed trips. **Now** a question made only of fare, passenger and filler words ("хүүхдийн үнэ", "үнэ хэд вэ",
"huuhdiin une hed ve") under a list shows each listed trip's fare (child fare with its age rule) from the
catalogue, no model call, and still lets the customer choose. Other questions ("хэд хоног вэ") keep
their path. Journey `a fare question right under a fresh list…` fails without the fix; live replay 0
fact issues.

## P2-2 — Website chat endpoint answers weakly — NOT REPRODUCED; one real gap (2026-10-31)
`/api/demo` (the website chat) answered "Бээжин" and "Бээжин үнэ" with a generic question during the
2026-10-30 smoke check, while Messenger lists the trips. Its pipeline differs from the webhook.
**Investigation 2026-10-31.** On current code the two endpoints gave the same replies: 12 turns on the live
catalogue with the real model (place, place + price, then "хүүхдийн үнэ"; 0 fact issues) and 8 cases offline.
The 2026-10-30 observation fell on the day of the OpenAI credit outage. **Real gap:** when the website chat
has no answer it tells the visitor "Энэ асуултыг манай аяллын зөвлөхөд дамжууллаа" but creates no lead and
alerts nobody (0 `demo:` leads exist). **Impact:** the endpoint serves this app's own landing page and the
admin test chat, not the booking website; the last 30 days hold 0 landing-page/admin sessions (all `demo:`
sessions were QA tooling), so no real customer was affected in that period.

## P2-6 — "Шинэ жилийн аялал" from the agency's own post — FIXED (2026-11-04)
The page posted "байгууллагын шинэ жилийн аялалаа энд хийгээрэй"; customers then asked for "the New Year
trip" as if it were one named trip ("Sain bnuu ene shine jiliin ayalal haashaa be", "шинэ жилийн аяллын
мэдээлэл авъя"). No trip carries that name, so the free-text model answered "no trip with that special
name; which country?", and the follow-up quoting the post's price in chat words ("<price> geed bga yum")
ended in a staff hand-off although the trip sold at exactly that price was in the catalogue.
**Now.** "шинэ жил / shine jil / шинэ оны / new year" with a trip or information word is a catalogue
question: the reply lists the trips leaving between December 1 and January 10 (the real departures and
fares), always with the website for the full schedule, and asks the customer to pick one. When nothing
leaves in that window the reply says so, gives the website, and shows the nearest departures instead.
A quoted price wrapped in chat words ("гээд байгаа юм", "geed bga yum", "гэсэн үнэтэй аялал байна лээ")
is read as the pasted price it is: the bare-price path names the trip sold at exactly that price (it is no
longer mistaken for a price objection or a trip question with no trip). A price no trip sells at is still
never matched to a near one. Journey `a New Year trip question lists the New Year departures…`
(`tests/forensic-regressions.test.ts`) fails without the fix. `npm run gate` and `npm run qa:live` were
not run for this change (no database or model key in the build environment).

## P2-2b — The home city named a trip — FIXED (2026-11-04)
Live 2026-11-04: "<border town>-аас Улаанбаатар орох хүн авах боломж байдаг уу" (a one-way pick-up the
agency does not sell) was answered with the one flight trip whose title names the home city, listing its
Ulaanbaatar days as the answer. Every trip leaves from and returns to the home city, so the word
(any case ending, Cyrillic or Latin, "УБ") now counts as a generic route word: it never identifies a trip
and is never "a place on the trip" for the day-list answer. "The two / three of us" words ("2 уулаа",
"хоёулаа") are generic too; typed in Latin they were a letter away from a red-named stop. The pick-up
question now gets silence plus a staff lead. Journey `the home city in a trip's title never picks that
trip…` (`tests/forensic-regressions.test.ts`) fails without the fix. Gate replay: 12 decisions changed,
all read (the home-city trip stops handicapping itself in the score, so pasted titles narrow from 6 to 3).

## P2-2d — Holidays as travel dates — FIXED (2026-11-04)
Live 2026-11-04: "цагаан сарын үейр ямар аялалууд байна" got the catalogue's soonest (November)
departures. Nothing read "цагаан сар" as a time, and "аялалууд" made it a whole-catalogue question.
**Now** (`src/lib/holidayCalendar.ts`): Цагаан сар (per-year table of the published days off, 2026–2030),
Наадам (11–15 July) and Шинэ жил (the agency's December–early January window) resolve to real dates with
the year, next occurrence first; "…дараа / өмнө" look 30 days after / before; "2028 оны цагаан сар" uses
that year. The shared date parser returns the window, so the catalogue list, the per-trip date answer, the
booking request and both model prompts all read it. The list puts trips whose days overlap the holiday
first, then departures within 7 days; nothing then gives "одоогоор алга" plus the closest departures as
nearby dates (or "хуваарь гараагүй" when they are months away). A year with no published Tsagaan Sar days
is never guessed: silence plus a staff lead. "Баярын өдрүүдээр" asks which holiday; the holiday greeting
("Сар шинэдээ сайхан шинэлж байна уу") is not answered with trips. Holiday names never identify a trip
(a trip titled "… ШИНЭ ЖИЛИЙН АЯЛАЛ" added the same day had become the answer to every New Year question
and to "Шинэ аялал гарсан уу"). **Maintenance:** add each new year's Tsagaan Sar days to the table when the
government announces them (the table ends at 2030). Journeys: `a holiday is a time…`
(`tests/forensic-regressions.test.ts`), rules in `tests/holiday-calendar.test.ts`; both fail without the fix.

## P2-2e — Calendar group: holiday + place, ordinary-word date follow-ups, unknown place, party fares, quoted price — FIXED (2026-11-07)
Live 2026-11-01..06 (six conversations). The decision "which window / which place" was made by word lists, so one
unlisted word flipped the answer. **Now**, one path each: (1) a holiday ask, with or without a place, is answered by
`holidayWindowListing` (`catalogListing.ts`): the window is named ("Цагаан сарын үеэр (2027 оны 2 сарын 6–9 орчим)"),
trips on the road over the holiday come first and are marked, the one titled for it before the rest, departures only
near it are marked "ойролцоо", and with nothing in the window the departures NEAREST TO THE WINDOW are shown (or
"хуваарь гараагүй" when months away) - never "Тэр хугацаанд гарах аялал алга" followed by earlier dates. The
catalogue-word gate (`isHolidayCatalogQuestion`) is gone. (2) A message is a NEW destination only when a word nothing
else explains (not a date, party, verb, filler or catalogue word) is left (`placeLikeTokens.ts`); the whitelist verdict
(`calendarWordsAreContextOnly`) is gone, so "2027 ионы 2-р сард аялах юмаа" is a date question about the trip on
screen, and the year the customer states is the year. (3) A place no trip goes to is a constraint: a time-only
listing says nothing (silence + lead) instead of listing other places' trips; an ended trip named by part of its name
gets the ended-trip notice. A place typed in Latin letters is matched by sound. (4) A party named by ages under a
displayed list is priced per trip through each trip's age bands (`buildAmbiguousPassengerTotalReply`). (5) A quoted
price (990000 / 990k / 990 мянга / 1 сая) matches ADULT fares first, weekday-schedule trips included; a round
amount no trip sells is read as a budget (a full digit string typed like an advert's price is still not guessed).
**Seam:** `getInheritedDateScope(history)` (`inheritedDateScope.ts`) is the one place the window of an earlier turn
is read; a sender-level constraint ledger (month, holiday, passengers, exclusions kept across turns) replaces its body.
**Open:** a month carried over from an earlier turn that the named place does not leave in stays silent + lead
(only a carried HOLIDAY window is answered, because that reply names the window it assumed). Journeys:
`tests/understanding-holiday-journeys.test.ts`, rules `tests/understanding-holiday-units.test.ts`; both fail without the fix.

## P2-2c — Two trips of one country both stop in the asked city — OPEN
"<улс> аялал <хот>-д ямар буудалд буудаллах вэ": two tours of that country list the city among their
aliases, and the score picks one (before 2026-11-04 it asked, but offered a tour that does not visit the
city and left out the one named after it). The honest answer is "which of these two?". A rule
"two or more trips cover every named place → ask" was tried and reverted: it also turned fully typed
sibling names into questions (51 gate changes). Needs a rule that excludes names the customer typed
in full or in order.

## P2-3 — Look-alike destinations — OPEN
Fuzzy matching can take a destination one letter away for another. Needs a data-side "not this place"
field, not code.

## P2-4 — Inbound messages missing from the conversation table — FIXED (2026-10-30)
**Evidence (production, read-only).** Five real customers had messages counted but none stored. Four
wrote while paused, before paused messages were stored (fixed 661c6bd). One question was delivered 31
times on 2026-10-10 and failed every time: never stored, answered or seen. On 2026-10-24, 39 replies over
2,000 characters were rejected by Meta and redelivered in a loop (long replies are split since).
Runtime logs are kept 1 hour on this plan, so none of it could be explained afterwards.
**Now.** Persisted, privacy-safe trail in `travel_error_logs` (7 days; admin error-log view):
`webhook.inbound_received` (every delivery, retries included), `webhook.inbound_duplicate`,
`webhook.get_started_silent`, `webhook.inbound_outcome` (answered / silent with reason / stored without
reply / failed with reason and attempt, plus route, stored, sent), `webhook.send.primary_failed`, and
`webhook.inbound_preserved_after_failures`. Ids are hashed (`senderHash`, `eventKeyHash`); no text or
phone. After 6 failed attempts of one message it is stored once, staff get a lead, and the event is
accepted so the loop ends; a failed attempt that sent nothing removes the copy it wrote.
**Reading it.** No `inbound_received` → Meta never delivered it. `inbound_duplicate` → a redelivery
skipped. `inbound_outcome` status `silent` → a deliberate rule (the reason says which). `failed` with
reason `delivery_failed:*` → Meta refused the reply; any other reason → processing failed.

## P2-5 — Test rows in the production database — FIXED (2026-10-30)
`travel_page_control` held rows for fixture pages ("fixture-page", "1234567890", "000000000000000", "0",
"1"). Cause: the schema bootstrap seeds a row per configured page, and local scripts (the gate, replays)
run against the production database with placeholder page ids from `.env.local`. Now only the production
deployment seeds page rows (a missing row means "not paused"); the five fixture rows were deleted, the two
real pages kept.

## P2-6 — Identity and context — OPEN remainder (owner decision + Instagram data)
Fixed on the branch (journeys `tests/understanding-routing-*.test.ts`): the selected trip stays the
default unless the customer names something it lacks; transport words and the trip's own towns never
switch it; "not that one, the other" resolves among the trips shown before; a weak alias inside a
longer word names no trip; a named full trip is announced as full with the open ones; closed
departures are called closed; a customer a consultant wrote to within 30 days is not sold
alternatives on a date miss; clock times only from the itinerary; a list never answers a question
none of its trips can answer.
**Fixed 2026-11-12.** A nickname carried by a full trip AND an open sibling no longer names the open one
alone (it quoted the open trip's price as the answer about the full one): when the customer's own words do
not clearly favour the open trip (score lead under 5), the reply says the full trip is full and lists the
open ones, the chosen one among them (`soldOutNamed.ts`, journey in
`tests/understanding-routing-unavailable.test.ts`, fails without the fix). Only on the turn the trip enters
the conversation; a trip typed in full, or already chosen, is answered as before. Model unavailable: a
switch named by one destination word already chooses that trip (260 combinations swept, no one-trip menu);
now guarded by a journey in `tests/understanding-routing-journeys.test.ts`.
Measured read-only on the live catalogue (2,084 real non-demo messages, 60 days): 30 change, all one pair (a full
direct-flight trip and its open land+flight sibling sharing the landmark name), including "<landmark> шууд аялалын
мэдээлэл" and "<landmark> Суудал дүүрсэн юм уу", which used to get the land+flight card. A menu tap on the open trip is
unchanged. Small open item: the full-trip notice is a bulleted list, so a bare "1" under it (here and in case 13) is
silence + a lead rather than a pick; the name or "эхнийх" works.
Still open (each a `test.todo` in `tests/understanding-routing-journeys.test.ts`):
- An existing customer who names one trip and a date it does not depart on still gets that trip's
  nearest departures (only the multi-trip date miss is silent). Owner decision: is that selling?
- Instagram threads carry no consultant rows, so the existing-customer signal is Facebook-only.

## P2-7 — Accuracy and cost work (branch `work/chatbot-accuracy-cost`, 2026-11-02) — OPEN items
Full results: `docs/chatbot-accuracy-cost-report-2026-11.md`. Still open after that work:
- **Seat questions for a date with no seat data.** "<trip> <date>-нд суудал байна уу" for a listed
  departure the website has no seat row for goes silent with a staff lead (owner's no-data rule). The
  held-out set expected the date to be confirmed; staff may prefer "гарах хуваарьтай, суудлыг зөвлөх
  тодруулна". Owner decision.
- **Reply model choice is unproven.** After this work only 2–3 of ~110 evaluated turns reach the free-text
  model, too few to compare gpt-4o with gpt-4.1-mini. It stays gpt-4o; compare again on a reply-focused
  set before switching (`OPENAI_REPLY_MODEL`).
- **Production numbers after deployment are not measured yet.** Cost and accuracy were measured on an
  invented catalogue (`npm run eval:chatbot`) and prompt sizes on the live catalogue (read-only). Read
  `travel_ai_usage` (environment `production`) for a week after deploying and compare with ≈ $1.05/day.
- **Model over-flagging.** The understanding model files answerable questions as "unsupported facts". Code
  now ignores a fact whose evidence is the whole question or a hotel property with no property word, and a
  topic only the model read; a partial-span flag still hands off. Watch `answer_plan` hand-offs with
  `other.unsupported` after deploying.

## P2-8 — A verb that sounds like a place is echoed as a place in a list headline — OPEN (seen 2026-11-21)

A question that names a place and then says "… ордог … аялал" (a trip "that goes to" it) gets the right
list, but the headline counts the verb as a second place when it sounds like the place before it
("<Place>, Ордог чиглэлд аялах боломжтой аяллууд"). The trips listed and their prices are right; only the
headline wording is off. Seen in a local replay on the live catalogue (mock model) while checking new
trips; not fixed in that change because it is reply wording (needs `npm run gate` and one `qa:live` run).

## P2-9 — Numbered list pictures and several picks at once — OPEN items (2026-12-12)

Shipped: a 2–10 trip list is one short line plus one album of the trips' pages, numbered (2026-12-13, see `trip-cards.md`),
«4, 7» answers each picked row, and a typed day of leaving and coming back gives the trips that fit or the closest real ones.

- **Facebook only.** Instagram, the demo page, and a list with fewer than two trip photos keep the text list.
  `TRIP_LIST_PICTURES=off` turns only the pictures off.
- **After several picks an unnamed follow-up («үнэ хэд вэ») is about the last trip answered**, and names it.
- **«2 1» under a list is not answered** (two rows, or two adults and one child): staff get the lead.
- **Four or more numbers** get one line asking for at most three.
- **Stored pictures** that a newer set replaced and no stored chat shows are deleted daily (`src/lib/chatRetention.ts`, 2026-12-12).
- **No real-model check of this change.** The one `qa:live` run on 2026-12-12 met an OpenAI account with no credit, so
  its replies came from the rules alone. The owner keeps that account empty on purpose.

### Poster tables matched to the chatbot and website (same day)

- Poster builder: punctuation variants of a band share a column; an undated price row covers the dates no dated row
  prices; a free infant kept only in `child_rules` is printed; a band with no amount gets no column.
- Fare reader: words in the age box of a band with no amount no longer make the whole date a contradiction.
- Nightly check: word order, punctuation and «нас» are not a fare wording difference; a band with no amount is not a
  price.

### A pasted check-in no longer switches the bot off (2026-12-18)

- Consultants paste the same nudge («did you choose your trip?», «our chat is busy, call us») to dozens of customers.
  Each one paused the bot, so a customer who then said yes to the bot's own question got nothing.
- `src/lib/staffCheckIn.ts`: 60+ letters (links aside), the same words sent to two or more other customers in 30 days,
  nothing about money, papers or a booking. Everything else a consultant writes still takes over.
- **Still open:** the first two customers to get a brand-new pasted text are still paused, since nothing yet shows it
  was pasted.
