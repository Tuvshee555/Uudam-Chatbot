# Project Instructions

## Git Delivery Preference

- When Codex completes a requested code change in this repository, it should normally finish by committing and pushing its own change set to the current branch after verification passes.
- Do not include unrelated dirty worktree changes in the commit or push.
- If the worktree contains unrelated changes, stage only the files Codex intentionally changed for the current task.
- If pushing is not possible because of authentication, branch state, remote configuration, failing checks, or unclear ownership of changes, state the blocker clearly instead of pretending it was pushed.
- If the user explicitly says not to commit or push for a task, follow the user's latest instruction.
- Claude Code sessions (every machine and the cloud) run `.claude/hooks/git-sync.mjs`: it pulls from GitHub at
  session start and before each message (fast-forward, or rebase of a clean tree; a conflicting rebase is
  aborted and reported), and at the end of a turn sends Claude back once to commit and push unpushed work.
  It never commits or pushes work by itself. The first Claude session in this repo on a machine installs it for every
  repo there (also `node .claude/hooks/git-sync.mjs install`), with the 30-minute background sweep and
  `pull.rebase` / `rebase.autoStash` / `fetch.prune`; `git config claude.gitsync false` turns it off for one repo,
  `CLAUDE_GIT_SYNC=off` everywhere.

## Branches: only `main` (owner's permanent rule)

- Only `main` exists, locally and on GitHub. Work on `main` directly when possible; any other branch is temporary.
- When the job on a branch is done: merge it into `main`, push `main`, delete the branch locally and on `origin`,
  remove its worktree, and switch back to `main`. Always, without asking.
- The git-sync hook deletes branches already fully merged into `main` by itself (locally, their clean worktrees, and
  on GitHub in the owner's own repositories), at session start and in a background sweep every 30 minutes
  (owner, 2026-11-21: two computers, "always pull, merge and delete useless branches").
- A branch with work not in `main`: changed in the last 30 days → merge it into `main` (keeping both sides' work in a
  conflict), run the checks, push, delete it locally and on `origin`. Changed in the last 2 hours → leave it (maybe
  live work on the other computer). Untouched for 30+ days → leave it unless the owner asks.
- Never delete tags: the 11 `archive/*` tags stay forever.

## Verification

- Before reporting a change as done, run the relevant checks for the scope of the change.
- Prefer `npm run typecheck`, targeted tests, full tests, and production build when the change touches bot routing, payments, customer documents, webhook behavior, or admin UI.

## Conversation-level regression (owner's standard, mandatory)

Reliability and the real customer experience come before any single fix. Unit tests alone are not
evidence that the chatbot works.

- Every change to replies, routing, trip matching, pricing, dates, booking, leads or the webhook must keep
  `npm run qa:conversations` green. It runs the customer-journey suites
  (`tests/conversation-journeys.test.ts`, `tests/forensic-regressions.test.ts`, and others) in CI and in the
  Vercel prebuild, so a broken journey cannot deploy.
- A fix for a conversation failure adds or extends a journey reproducing that conversation's shape
  (invented trips only), and that journey must fail without the fix.
- Before merging such a change, run `npm run qa:live` (live catalogue read-only, real model, nothing sent).
  It must report 0 fact issues; read every changed reply. The owner allows it on the normal OpenAI key
  (2026-10-30); it stays opted in and capped (below).

## AI spend safeguards (owner's, non-negotiable)

- IRON RULE (owner, 2026-12-15): never send scripted, looped, parallel or bulk messages to a live or deployed model
  route of any project (demo chat, bot, webhook, eval route). One Anthropic account pays for several projects; a test
  script on another project's live demo emptied it in a day and left this bot without AI.
- Routine tests never call a model: `scripts/run-tests.mjs` strips every provider key and runs with a mock.
- New bot features should add nearly no model spend: rules and fixed text first (owner, 2026-12-18: "I want cost to be
  nearly a zero").
- A cheaper model may be compared with the answering one only silently (`src/lib/understandingShadow.ts`): after the
  real answer is decided, until a set end date, under a daily cap in code. A model is switched only on that evidence
  (owner, 2026-12-19: "nothing real will happen, we always compare for 3 days"; and accuracy comes before cost).
- Every script that spends model credit (`qa:live`, golden questions, catalogue demo, real-conversation
  replay, mimic scoring) goes through `scripts/lib/evalGuard.mjs`. It uses the normal `OPENAI_API_KEY`
  (or an optional `EVAL_OPENAI_API_KEY`) and refuses unless `EVAL_RUN_APPROVED=1` is set for the run, the
  target is not the production site, and no other evaluation run is going. It prints the estimated calls
  and cost first. `EVAL_MAX_MODEL_CALLS` (default 150) is a hard stop. The owner allows reasonable test
  runs on the existing credit without asking each time; never loop runs or remove the cap.
- Spend as little credit as possible (owner, 2026-11-04): run every free check first, then at most ONE
  paid run per change, at the end. A failure in a paid run is fixed and verified with free checks; re-run
  it only when the fix changed bot behaviour, never to confirm a test-script fix. Report the runs and cost.
- The GitHub "Live replay" workflow is manual only and needs `approve: yes`.
- Model spend is recorded per day, environment, model and source in `travel_ai_usage` (admin System
  page). `AI_DAILY_BUDGET_USD` (default 20) raises a critical issue when production spend passes it.
- When the model fails on Messenger, the customer gets one short Mongolian notice
  (`AI_OUTAGE_HANDOFF_REPLY`) after the staff lead, never silence and never repeated within 30 minutes.
  Billing and key failures alert staff at once; rate-limit and provider failures alert once they persist.
- Never weaken or delete a journey assertion to make a change pass. If an expectation must change, say
  why in the commit message.
- When measuring real behaviour from `travel_conversations`, exclude `demo:` senders (test sessions,
  87% of rows as of 2026-10-30).
- Known open failures stay visible as `test.todo` and in `docs/chatbot-followups.md`; never report the
  chatbot as fully reliable while one is open.

## Admin Appearance

- Keep the admin interface in the user's white/light theme, including the desktop sidebar, mobile navigation, login, and content.
- Preserve that theme when improving layouts unless the user explicitly requests another theme.

## Bot answer rules (owner's, non-negotiable)

- No data, no answer: if the trip data does not hold the answer, the bot sends nothing and staff get a hand-off lead. Never a guessed trip, a vague-word mapping, or a polite deflection presented as an answer.
- The bot only answers. It never writes on its own to a customer who went quiet: the timed follow-up messages were removed
  completely (owner, 2026-12-22) and `tests/no-follow-up-journeys.test.ts` holds it. Do not bring them back unless he asks.
- Every customer-facing reply must leave through `deliverFastPathReply` (or the model path) in `src/pages/api/webhook.ts`, where `tripGrounding.ts` holds back a one-trip reply about a trip the conversation never pointed to. Do not add a branch that sends around it.
- Before pushing any change to trip matching, routing or reply wording, run `npm run gate` (read-only, no AI calls) and read every changed decision it prints. `npm run gate -- --save` only after the changes are judged correct.
- Never write a real trip, place, price or date into code, comments, tests or scripts; use invented names.
- Several agents have edited this repo at the same time and fixed the same bug twice. Pull first, check `git log`, and stage only your own files.

## Operating notes (verified 2026-12-18; Claude memory notes are per machine, these are shared)

- **Production data is read-only for audits.** Use `pg` with every query inside `BEGIN READ ONLY … ROLLBACK`, scripts and exports under `tmp/`
  (gitignored; exports hold customer text). Never run the app, `listTrips()` or the QA scripts against the production database:
  `listTrips()` schedules trip-schedule maintenance writes and `ensureTravelSchema()` runs `ALTER`/`CREATE` statements. A deliberate write goes
  through `connectedTripMutation` (poster version = rollback point, website sync queued) after a backup, as `scripts/apply-photo-plan.ts` does.
- **Which model answers:** Claude when `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` are set (env.ts), OpenAI as the backup. Production secrets live
  only in Vercel; `.env.local` (gitignored) holds the database URLs and the OpenAI key.
- **`npm run gate` compares with `tmp/replay-gate-baseline.json`, which is gitignored: every machine has its own baseline.** It prints decisions that
  moved since that machine last saved it, not since the last commit. To see what one change moves, run the gate on `main` with and without it and diff.
- **Photos live on our own media service** (Cloudflare R2, `src/lib/mediaHost.ts`). Cloudinary was disabled on 2026-12-02; trips keep their old
  Cloudinary links, which `mediaUrl` maps to the new host. Never add a Cloudinary dependency.
- **After a merge run `npm ci`** (merges bring new dependencies), then `npm run typecheck`, `npm test`, `npm run qa:conversations` (all mocked).
- `gh` is not installed on the home PC; use plain git, and `npx vercel ls uudam-chatbot --prod` to see deployments.
- «Бүртгэл» (`docs/register.md`): names, days and fares come from the contract and are never copied; land prices
  and profit must be left out by the server for everybody but the owners list, not hidden on the screen.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
