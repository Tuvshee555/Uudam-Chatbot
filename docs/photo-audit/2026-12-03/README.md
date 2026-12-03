# Photo audit, 2026-12-03

Asked for by the owner after the Cloudinary account was disabled (2026-12-02): bring the lost photos
back, replace what cannot be found, and never show the same idea twice in one trip (two Great Wall
photos, three fireworks, four times the same pagoda).

**Recovered.** Originals were found in their Wikimedia sources and in the stored trip PDFs
(`poster_pdf_cache`; the cache key names the exact photo links a PDF shows; every pairing that
could be checked against a known picture matched). They are on the media service under their old
ids, so no trip row changed.

**Replaced or removed.** All 50 live trips were laid out on contact sheets in site order and looked at
one by one; 28 changed. Rules:

- one picture per sight or idea within a trip;
- a new photo shows something the trip's own program names (checked against the day text; three trips
  were left as they were because no candidate did);
- a border, bus or flight-home day has no place photo rather than a repeat;
- at least six photos per trip after the change; a price-document screenshot was taken out.

New photos are freely licensed (CC0 / CC BY / CC BY-SA), with author, licence and page kept in
`extra.photo_credits`. The six website category pictures are CC0 photos under the old ids
(`category-photos.json`), so they need no credit line.

Not done: photos of hidden trips that had no source, and the bot's own reminder picture
(`extra.reminder_photo_url`), which was made by the agency.

Files: `photo-plan.json` (the plan the applier ran), `photo-plan.hosted.json` (hosted copy of each new
photo), `backup-T15.json` and `backup-before-plan.json` (the exact previous state of every touched
trip; restore from its entry, or from the `poster_trip_versions` row each write left).

Applied with `scripts/apply-photo-plan.ts`: dry run, one trip, then the rest. All 28 saved, none skipped.

## Second round, same day

- `photo-plan-2.json` (12 trips, applied the same way, previous state in `backup-before-plan-2.json`): three more
  live trips whose pictures looked alike (Bali, Hainan direct flight, Zhangjiajie) and nine hidden trips that still
  had lost photos. Some hidden trips now have fewer than six photos; look at them before publishing.
- 11 hotel photo links in two Thailand trips pointed to files that no longer exist anywhere and were removed
  (`backup-hotel-photos.json`). The hotels stay listed. Staff should upload new photos of The Twin Towers Hotel and
  Bay Beach Resort: pictures of another hotel must never stand in for them.
