# The bot on Claude (Anthropic): one switch

Owner, 2026-11-22: "make it only use the Anthropic key ... use Haiku on the simple ones". The
admin assistant has run on Claude Sonnet 5.5 since 2026-11-22 (`ASSISTANT_PROVIDER=anthropic`,
`src/lib/assistantAgent/anthropicTools.ts`). This switch moves **every other AI call** too:
customer replies, which-trip understanding, chat memory, new-trip files, price photos, customer
documents (images and PDFs), photo queries and ranking, the daily health ping.

## Switch

| Variable | Value | Meaning |
|---|---|---|
| `AI_PROVIDER` | `anthropic` | Claude answers every bot AI call. Remove it to go back to OpenAI. |
| `ANTHROPIC_API_KEY` | the key | Required. Without it the bot stays on OpenAI. |
| `AI_OPENAI_BACKUP` | `off` | Optional. By default OpenAI answers when a Claude call fails (credit out, outage) as long as `OPENAI_API_KEY` exists. `off` = Claude only. |
| `AI_CLAUDE_SMART_MODEL` | `claude-sonnet-5-5` | Optional override of the smart model. |
| `AI_CLAUDE_FAST_MODEL` | `claude-haiku-5-5` | Optional override of the fast model. |
| `AI_CLAUDE_EFFORT` / `AI_CLAUDE_CAREFUL_EFFORT` | `low`…`max` | Optional. Default `medium` (Haiku `low`). |

With `AI_PROVIDER=anthropic` and the Anthropic key set, `OPENAI_API_KEY` is no longer required.
Removing it also removes the backup.

## Which model does what

The code still names the OpenAI model each call was tuned for. `src/lib/anthropicChat.ts` maps it:

- **Claude Haiku 5.5**: the calls that ran on `gpt-4o-mini` / `gpt-4.1-nano`, the simple ones
  (photo search words, photo ranking, the health ping, chat memory notes, category labels).
- **Claude Sonnet 5.5**: everything else (customer replies, trip understanding, customer images
  and PDFs, new-trip files, price tables).

Customer steps answer at once with no thinking, so they reply about as fast as the OpenAI models.
Admin file work (`travel.ops.*`, price tables, file text) thinks first.
When Sonnet is overloaded or rate-limited, Haiku answers instead of nobody.

## What stays the same

- Every call still goes through `askOpenAIChatParts` (`src/lib/openaiFallback.ts`), which hands it
  to Claude first. No caller changed.
- A declined or empty reply is `REFER`: no answer to the customer, and staff get a lead.
- Spend is recorded per model in `travel_ai_usage` (admin System page).
- Claude failures show on the System page as "Claude (Anthropic)" with the console link.

## Checks before flipping production

1. Free: `npm test` (`tests/ai-claude-provider.test.ts`), `npm run qa:conversations`.
2. One paid run on Claude:
   `AI_PROVIDER=anthropic AI_OPENAI_BACKUP=off EVAL_RUN_APPROVED=1 npm run qa:live`.
   It must report 0 fact issues. Compare it with the last OpenAI report.
3. Add `AI_PROVIDER=anthropic` in Vercel (production) and redeploy. To revert, remove it and redeploy.

## Where the money goes (measured 2026-12-18)

Production, 14–18 December (5 days, `travel_ai_usage`): $7.06, about $1.40 a day. Prices used: Sonnet 5.5 $2 / $10 per
million tokens in / out, cache read $0.10, cache write 2× input for the one-hour cache (Anthropic's price list as
bundled on 2026-11-03; check the live pricing page before relying on them).

| Call | Model | Calls | Read from cache | Cost | Per call |
|---|---|---|---|---|---|
| Which trip is meant (`trip_understanding`) | Sonnet | 304 | 86% | $2.07 | $0.0068 |
| Free-form reply (`api.webhook`) | Sonnet | 69 | 61% | $1.82 | $0.0264 |
| Customer photos and documents (`customer_documents.extract`) | Sonnet | 82 | 0% | $1.24 | $0.0151 |
| Admin: trip files, assistant, card rewrite (`travel.ops.*`) | Sonnet | 27 | part | $1.42 | — |
| About a thousand small Haiku calls (`api.webhook.*`) | Haiku | ~1,000 | 0% | $0.30 | $0.0003 |

Owner, 2026-12-18: lower the cost only where no accuracy is lost. So nothing here changes a model, a prompt or an
effort level; only how the same prompt is cached.

- **Each bot keeps its own reply prompt warm** (`promptKeepWarm.ts`). The second brand's catalogue carries its own
  prices, so its reply prompt is a different text; with one note for both bots, only the one that answered last was
  kept warm and the other paid a full write (about $0.07) on its next answer.
- **A cached head never ends in white space** (`anthropicChat.ts` `toClaudeContent`). Every one of the 25 keep-warm
  touches of the which-trip prompt that week wrote the text anew (6,200 tokens at twice the input price) instead of
  reading it: its head ended in a line break, and the API drops white space at the end of a message, so a touch (the
  head alone, last in the message) never matched what the real question had cached. Proven with a four-call probe on an
  invented prompt (about $0.045): head ending in a line break, touch writes; ending in a letter, touch reads. The line
  break now starts the text after the head; the model reads the same characters. Those writes were also missing from
  the spend table, which counts a touch as a read.
- **A touch that writes is not repeated** until a real answer comes.
- **The window is wider and the night is bridged for the reply prompt**: a touch from 35 minutes on (was 40), for
  twelve hours after the last question (was eight), and a scheduled job (`keep-warm.yml`) touches too. The which-trip text
  opens with the day's date, so it is not kept past midnight in Ulaanbaatar.

**Cache writes were the largest single cost**: about 125,000 tokens a day written to the one-hour cache at $4 a million
(65,000 for which-trip, 60,000 for replies), plus 22,000 a day by the failing touches: roughly $0.60 of the $1.40 a
day. Each prompt should now be written about once a day per bot plus once per catalogue change.

Expected: roughly $8 to $11 a month less (from about $42 to about $31 to $34), an estimate from the token counts above.
Check after a week in `travel_ai_usage`: the "read from cache" share should rise (replies from 61%, which-trip from
86%), the cost per call should fall (replies from $0.026, which-trip from $0.0068), and `ai.cache_touch_wrote` should
no longer appear in the error log.

What is left after that is mostly not cache: reading customer photos (about $7 a month), admin work (about $8), the
answers themselves. Reaching $20 to $25 needs a cheaper model on one step, which is a trade: measure it first by
running the cheap model silently beside the current one on real messages and comparing, never by switching blind.

Not done, because each trades accuracy for cost and needs a paid evaluation first: a cheaper model for which-trip
understanding, for replies, or for reading customer photos; a smaller catalogue in the reply prompt.

## A cheaper which-trip model, compared silently first (2026-12-19)

Owner: try cheap models on the easy steps, but compare for three days first, with nothing real changing.

`src/lib/understandingShadow.ts`: after the which-trip model has answered a real Messenger customer, the same prompt
goes to a candidate model and both readings are stored in `travel_understanding_shadow` (the customer's message, both
JSON readings, which fields differ, time and tokens; kept 30 days). The reply is already decided when the candidate is
asked. Not for the demo page.

- **On only until `extra.understanding_shadow_until`** (a date in the bot settings), at most 150 calls a day per
  candidate (`UNDERSTANDING_SHADOW_DAILY_CAP`), off with `UNDERSTANDING_SHADOW=off`.
- **Candidate 1: Claude Haiku 5.5**, on the account the bot already uses. $0.10 / $0.50 per million tokens against
  Sonnet's $2 / $10: about $0.001 a message, so three days at about 55 messages a day cost about $0.17.
- **Candidate 2 (off)**: any model behind an OpenAI-style API, when `UNDERSTANDING_SHADOW_ALT_URL`, `_ALT_MODEL` and
  `_ALT_KEY` are all set in Vercel. It sends customers' messages to that company; setting the key is the owner's call.
  Prices seen on 2026-12-19 (third-party pages that disagree, not the vendors' own): DeepSeek's small model about
  $0.14 to $0.30 in and $0.28 to $1.20 out per million, Kimi's current models $2 to $3 in and $10 to $15 out. So
  neither is cheaper than Haiku by an amount that matters here, and Kimi costs as much as Sonnet.

**Reading the result** (read-only): per candidate, the share of `status = 'done'` rows with `agree`, and the share
whose `differs` holds none of `trips`, `certainty`, `intent`, `need` (those four send the customer down another
path; the rest change a detail of the answer). Then read every row that differs on one of the four, with its
`message`: sometimes the cheaper model is the one that is right. Switch (`understandingModelName`) only if those rows
are few and no worse than the answering model's own mistakes; a switch is a routing change, so `npm run gate` and one
`qa:live` run come before it.

### Result of the first test: Haiku is not a fit for which-trip reading (2026-12-19)

One offline run (`tmp/haiku-replay.ts`, not committed: it reads real chats): 75 real customer messages of the last ten
days, each read by Sonnet and by Haiku through the bot's own call path with the settings a switch would use. 150 calls,
about $0.30. The bot's memory of the list on screen and the chosen trip is not in the database, so both models read
with the stored conversation only.

- Same reading in every field: 12 of 75. Same path (trips, certainty, intent, need): 26 of 75.
- Read one by one against the customer's words, about 15 of the 75 held a clear Haiku mistake that changes what the
  customer gets; Sonnet had one or two in the same set. Haiku's kinds of mistake:
  - a trip to another country added to one destination's list, the same trip five times;
  - a destination typed in Latin letters not recognised at all, though a trip goes there;
  - children's ages merged («6 and 7» read as two six-year-olds) and «2 years 9 months» read as two infants of nine months;
  - a departure date and a transport written in that the customer never stated (the prompt forbids it);
  - a numbered pick from the bot's own list marked as a destination no trip visits;
  - short follow-ups («how much?») read as about no trip, or answered with a dozen trips.
- Not measured: how often Sonnet disagrees with itself (its trip lists for one city differed between two messages).

So which-trip reading stays on Sonnet. The live comparison runs to its end date as a second look with the bot's full
memory; do not switch on it unless it contradicts this clearly. Haiku already answers the simple steps (about a
thousand small calls in two weeks for about $0.30).
