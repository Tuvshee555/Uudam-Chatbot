# UUDAM Instagram through the Ursgal hub

The original UUDAM Meta app has no Instagram permission (its token holds only `pages_messaging` and
`public_profile`, see `meta-app-migration.md`). The Meta app "Ursgal Digital" (1153306444307981) has
`instagram_basic` and `instagram_manage_messages`. Its one webhook is the hub at
https://www.ursgaldigital.com (repo `ursgal-digital-clean`), so UUDAM's Instagram account is
connected there and the hub forwards its events here.

Messenger does not change: it stays on `FACEBOOK_PAGES` and the UUDAM app.

## What the code does

| Concern | Behaviour |
|---|---|
| Signature | A delivery with `x-ursgal-signature` is checked against `URSGAL_HUB_SECRET` and `URSGAL_HUB_ROUTE_ID` (`ursgalHub.ts`, `ursgalHubClient.ts` copied unchanged from the hub). It must be signed in the last 5 minutes. It never carries Meta's signature. Without both settings every hub delivery gets 401. |
| What is answered | `object: "instagram"`: messages and comments. `object: "page"`: only new comments under the Facebook posts. The hub's app is subscribed to the whole Page, but the hub passes on nothing else of it (`commentsOnly` in the hub repo), and what still arrives is answered 200 and dropped here (`webhook.hub_event_ignored`): the UUDAM app already delivers Messenger. |
| Comments (31 Dec 2026) | `commentReplies.ts`. A comment with one of the admin's words («Коммент автомат хариу») gets one private message through the hub's token, once per person and post. A post that names one open trip gives that trip's page and makes it the selected trip. Under the comment itself only on Instagram: on Facebook that needs `pages_manage_engagement`, which neither app has. A 4xx from Meta is final, anything else is tried again. Fixed text, no model. |
| Call button | `callButtons.ts`: our numbers in a contact or hand-off reply become buttons. Messenger: a real call button per number. Instagram has no call button, so «📞 Залгах» opens the website's contact page. |
| Profile | `senderNames.ts` stores the public Instagram profile (name, username, followers, follows us) in `travel_senders.profile`; staff see «Нэр (@username)». |
| Tap questions | `instagramMenu.ts` sets four ice breakers and the ≡ menu once, only where the account has none. |
| Trip link and picture | `tripCards/send.ts` sends them on Instagram too since 31 Dec 2026. |
| Timing | The hub waits 8 seconds, then tells Meta to retry. A hub delivery is answered 200 at once, and the events are processed in the background (`waitUntil`, within `maxDuration`). A retry is absorbed by the 48-hour `mid` memory. |
| Token | For each Instagram entry, the hub lends the UUDAM Page's token (`POST /api/meta/page-token`). It is used only if the hub's Page is linked to that same Instagram account. It is kept in memory for 10 minutes (`lentPageTokens.ts`), never stored or logged. No token, no reply (`webhook.hub_token_unavailable`). |
| `appsecret_proof` | The hub sends its own proof with the token, since this deployment never holds the Ursgal app's secret. Every Graph call takes its proof from `appsecretProofFor` (`env.ts`). |
| Replies | Through the same paths as before (`deliverFastPathReply`, the model path), sent as the Instagram account (`POST /{ig-id}/messages`). |
| Echoes | Recorded in `travel_echo_events` with `delivered_by = 'hub'`. Instagram gives no app id, so the message itself is judged (`instagramHub.ts` `verifyInstagramEcho`): the bot's own recorded ids, Meta's greeting within 20 seconds of the customer, otherwise a consultant, who then owns the chat until «Ботод буцаах», as on Messenger. |
| Failures | Nobody redelivers after the 200, so the bot tries a failed delivery twice more itself (1.5 s, 5 s) and, if it still fails, keeps the message in the chat history and leaves staff a lead (`finishHubDelivery`). |

## Settings (Vercel → uudam-chatbot → Production only)

| Variable | Value | Sensitive |
|---|---|---|
| `URSGAL_HUB_ROUTE_ID` | the route id shown at /holboh/admin (16 hex characters) | no |
| `URSGAL_HUB_SECRET` | the route secret, shown **once** when the route is created | yes |
| `URSGAL_HUB_PAGE_ID` | optional; default is the first `FACEBOOK_PAGES` page (UUDAM, 1010493442437235) | no |
| `URSGAL_HUB_URL` | optional; default `https://www.ursgaldigital.com` | no |

The build preflight stops a deploy that has only half of these, or a value in the wrong form. The
live deployment keeps serving. Vercel applies variables only to new deployments: Redeploy after a
change.

## Connecting, in this order

1. Deploy this code. With no `URSGAL_*` variable it changes nothing.
2. At https://www.ursgaldigital.com/holboh/admin, create a route.
   - Name: Uudam.
   - Webhook URL: `https://uudam-chatbot.vercel.app/api/webhook`.
   - Put its id and secret in the two variables above, then Redeploy.
3. At https://www.ursgaldigital.com/holboh, log in with an account that is admin of the UUDAM Page.
   Choose **UUDAM Travel Agency** and its Instagram account. The Instagram account must be a
   professional account linked to that Page.
4. At /holboh/admin, assign the UUDAM Page to the Uudam route **right away**. The hub never answers
   UUDAM's Messenger (`META_IGNORE_ACCOUNTS`). Until the Page is assigned, though, the hub's general
   assistant would answer its Instagram. Before App Review it can only reach people with a role on
   the Ursgal Digital app.
5. Test: an Instagram account with a role on the Ursgal Digital app (until App Review, nobody else gets
   a reply) sends the UUDAM Instagram account a question about a trip. Expect exactly one reply, and in
   the logs:
   - `webhook.received` with `deliveredBy: "hub"`;
   - `meta.instagram.request_success`.
6. App Review approved the Ursgal Digital app on 26 Dec 2026: every customer gets answers.

## When the token dies

The hub's Page token dies when the person who connected the Page changes their Facebook password (28 Dec 2026: every
Instagram reply failed with code 190, subcode 460, until the Page was connected again on 31 Dec). Cure: a Page admin opens
https://www.ursgaldigital.com/holboh, chooses the Page and the Instagram account again and saves. The route stays.

## Stopping it

- Disconnect UUDAM at https://www.ursgaldigital.com/holboh/huudas. The hub unsubscribes the Page and
  deletes its token.
- Do **not** delete the Uudam route or assign the Page to «Hub-ийн туслах»: either one hands UUDAM's
  Instagram messages to the hub's general assistant.
- Do not remove the two variables while the Page is still routed here. Every delivery would be refused,
  and the hub would keep telling Meta to retry.

## Status

- 2026-11-21: connected. Hub route «Uudam Travel» (`7c9ec704e3ae5057`); the UUDAM Page is assigned to it,
  and Instagram account @uudam_travel_agency (17841465053339386) comes with it. Tested from an Instagram
  account with a role on the Ursgal Digital app. A question about December trips got one reply
  (route `catalog_listing`, `meta.instagram.request_success`).
- The UUDAM Instagram account also has Meta's own instant reply: the consultants' phone numbers and a
  WhatsApp card, sent on a customer's first message. It arrives as an echo with no app id
  (`classification: unknown`), so it pauses nothing. Until App Review, it is the only answer most
  customers get. Afterwards, decide whether to keep it next to the bot's reply.
- 2026-12-27: the first messages from ordinary customers arrived (03:05 and 07:15 UTC). Both were lost to one slow Redis
  answer each; fixed the same day (retries above).
