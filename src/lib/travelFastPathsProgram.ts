/**
 * Program/itinerary fast-path replies: brochure lookup, media URLs, and the
 * "send me the program" reply builder.
 */

import { placesMissingIn } from "./placeCoverage";
import { TRIP_MEDIA_UNAVAILABLE_SILENT } from "./reply";
import { buildFareSection } from "./tripFareBlock";
import { intentTextOf } from "./customerTurn";
import type { TravelTrip } from "./travelOps";
import {
  findTripMatches,
  getAliases,
  getTripNameHaystack,
  getTripBrochureAsset,
  getTripWebsiteLink,
  hasProgramIntent,
  isPosterLinkedTrip,
  isGenericConfirmationText,
  keywordTokens,
  normText,
  queryNamedPlaces,
  queryRequestsDurationDays,
  queryWantsFlight,
  queryWantsLandFlightCombo,
  queryWantsLandOnlyEnhanced,
  resolveTripFromUserMessage,
  tripMatchesRequestedDuration,
  tripDurationDays,
  tripIsLandFlightCombo,
  type ProgramAsset,
  type TripProgramReplyResult,
  type TripResolution,
} from "./travelFastPathsSearch";
import { buildAmbiguousTripReply, formatExtraFeesLine, hasPriceIntent } from "./travelFastPathsPricing";
import { replyPreferences } from "./chatbotReplyPolicy";
import { aliasOccursInText } from "./aliasMatch";
import { isAttributeWord } from "./travelModeWords";
import { ENDED_TRIP_GROUP_LINE, ENDED_TRIP_MARKER, NEVER_DATED_LINE } from "./endedTripWording";

const PROGRAM_ONLY_QUERY_WORDS = new Set([
  "хөтөлбөр",
  "program",
  "pdf",
  "зураг",
  "өдөр",
  "үзэх",
  "үзье",
  "medeelel",
  "мэдээлэл",
  "itinerary",
]);

// Matches MAX_TRIP_PHOTOS in welcomeFlow.ts. Kept local so this module stays a
// leaf (importing welcomeFlow would drag in its DB/env chain).
const MAX_PROGRAM_PHOTOS = 5;

/**
 * Trips that share a DESTINATION the customer named without naming the full
 * route (e.g. one city that appears in both a land tour and a flight combo).
 *
 * The destination vocabulary is derived from the catalog itself — keywordTokens
 * strips generic travel words, so what is left is the identifying part of a
 * route name. This used to be hardcoded to one specific destination, which
 * meant every OTHER destination silently behaved differently and a renamed or
 * removed trip turned the branch into dead code.
 */
function findDestinationMentionedTrips(query: string, trips: TravelTrip[]): TravelTrip[] {
  const queryTokens = new Set(keywordTokens(query).filter((token) => token.length >= 5));
  if (queryTokens.size === 0) return [];
  return trips.filter((trip) =>
    keywordTokens([trip.route_name, ...getAliases(trip)].join(" ")).some(
      (token) => token.length >= 5 && queryTokens.has(token),
    ),
  );
}

function tripGeneralPhotoUrls(trip: TravelTrip): string[] {
  return (trip.photo_urls || [])
    .filter((url): url is string => typeof url === "string" && url.startsWith("https://"))
    .slice(0, MAX_PROGRAM_PHOTOS);
}

function uniqueTripsByRouteName(trips: TravelTrip[]) {
  const seen = new Set<string>();
  return trips.filter((trip) => {
    const key = normText(trip.route_name);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function tripHasFlightSignal(trip: TravelTrip) {
  const haystack = normText(
    [trip.route_name, trip.category, trip.source_description, trip.notes].filter(Boolean).join(" "),
  );
  return (
    haystack.includes("нислэг") ||
    haystack.includes("шууд") ||
    haystack.includes("онгоц") ||
    tripIsLandFlightCombo(trip)
  );
}

export function pushMediaUrl(target: string[], value: unknown) {
  if (typeof value === "string" && value.startsWith("https://") && !target.includes(value)) {
    target.push(value);
  }
}

export function getTripProgramMediaUrls(trip: TravelTrip): string[] {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const urls: string[] = [];

  const directKeys = [
    "program_images",
    "program_image_urls",
    "itinerary_images",
    "itinerary_image_urls",
  ];
  for (const key of directKeys) {
    const value = extra[key];
    if (!Array.isArray(value)) continue;
    for (const item of value) pushMediaUrl(urls, item);
  }

  const mediaAssets = extra.media_assets;
  const visit = (value: unknown, path = "") => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, path);
      return;
    }
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const metaText = [
      path,
      typeof record.kind === "string" ? record.kind : "",
      typeof record.type === "string" ? record.type : "",
      typeof record.category === "string" ? record.category : "",
      typeof record.purpose === "string" ? record.purpose : "",
      typeof record.label === "string" ? record.label : "",
    ]
      .join(" ")
      .toLowerCase();
    const isProgramLike =
      metaText.includes("program") ||
      metaText.includes("itinerary") ||
      metaText.includes("хөтөлбөр") ||
      metaText.includes("өдөр");

    if (isProgramLike) {
      pushMediaUrl(urls, record.url);
      pushMediaUrl(urls, record.src);
      pushMediaUrl(urls, record.image_url);
      pushMediaUrl(urls, record.imageUrl);
    }

    for (const [key, nested] of Object.entries(record)) {
      visit(nested, `${path} ${key}`);
    }
  };

  visit(mediaAssets, "media_assets");
  return urls.slice(0, 6);
}

export function getTripItineraryLines(trip: TravelTrip): string[] {
  const extra = (trip.extra || {}) as Record<string, unknown>;
  const rawDays = Array.isArray(extra.itinerary_days) ? extra.itinerary_days : [];
  const lines: string[] = [];

  for (const [index, item] of rawDays.entries()) {
    if (typeof item === "string" && item.trim()) {
      lines.push(`• Өдөр ${index + 1}: ${item.trim()}`);
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const dayValue =
      typeof record.day === "number"
        ? record.day
        : typeof record.day_number === "number"
          ? record.day_number
          : index + 1;
    const title = typeof record.title === "string" ? record.title.trim() : "";
    const description = typeof record.description === "string" ? record.description.trim() : "";
    const summary = [title, description].filter(Boolean).join(" — ");
    if (summary) {
      lines.push(`• Өдөр ${dayValue}: ${summary}`);
    }
  }

  return lines;
}

function buildTripSummaryLines(trip: TravelTrip, now: Date): string {
  const lines: string[] = [];
  if (trip.duration_text && !isGenericConfirmationText(trip.duration_text)) {
    lines.push(`⏱ ${trip.duration_text}`);
  }
  // The same fare and date lines as every other trip card (tripFareBlock.ts), for every trip.
  // This card used to fall back to the trip's top-level adult and child price, which dropped
  // the other child bands and the free infant, and to say nothing about a trip with no fare.
  // A trip with no fare now prints the no-data sentence: silence and a staff lead.
  const fees = formatExtraFeesLine(trip);
  lines.push(...buildFareSection(trip, now, fees ? [fees] : []));
  return lines.join("\n");
}

function buildShortMediaReply(trip: TravelTrip): string {
  return `${trip.route_name}\nЗураг хавсаргалаа.`;
}

export function buildTripProgramReply(
  text: string,
  trips: TravelTrip[],
  now = new Date(),
): TripProgramReplyResult | null {
  // Asked by the customer, not implied by a trip NAME: tapping a trip named
  // "<хот> [сар]-р сарын аяллын хөтөлбөр" is choosing it, not asking for its PDF.
  const intentText = intentTextOf(text, trips);
  const requestedDuration = queryRequestsDurationDays(text);
  if (!hasProgramIntent(intentText) && !requestedDuration) return null;

  const query = normText(text);
  const wantsCombo = queryWantsLandFlightCombo(text);
  const wantsLandOnly = queryWantsLandOnlyEnhanced(text) && !queryWantsFlight(text);
  const wantsFlight = queryWantsFlight(text);
  const exactMentionedTrips = trips.filter((trip) => {
    if (query.includes(normText(trip.route_name))) return true;
    return getAliases(trip).some((alias) => aliasOccursInText(alias, text));
  });
  // A shared destination word is NOT the same as naming a trip. When several
  // tours visit the destination the customer said, that is precisely when the
  // bot must ask which one — so the expansion only counts as a "mention" if it
  // lands on exactly one trip. Otherwise it is used purely to SCOPE the
  // fallback pools below, which is what keeps a destination question from
  // falling back to the entire catalog.
  const destinationTrips = findDestinationMentionedTrips(query, trips);
  const destinationPool = destinationTrips.length > 0 ? destinationTrips : trips;
  const mentionedTrips = uniqueTripsByRouteName([
    ...exactMentionedTrips,
    ...(destinationTrips.length === 1 ? destinationTrips : []),
  ]);
  const exactMentionedComboTrips = mentionedTrips.filter((trip) => tripIsLandFlightCombo(trip));
  const exactMentionedLandTrips = mentionedTrips.filter((trip) => !tripIsLandFlightCombo(trip));
  const scopedTrips = wantsCombo
    ? exactMentionedComboTrips.length > 0
      ? exactMentionedComboTrips
      : destinationPool.filter((trip) => tripIsLandFlightCombo(trip))
    : wantsLandOnly
      ? exactMentionedLandTrips.length > 0
        ? exactMentionedLandTrips
        : destinationPool.filter((trip) => !tripIsLandFlightCombo(trip))
      : wantsFlight
        ? mentionedTrips.length > 0
          ? mentionedTrips
          : destinationPool.filter((trip) => tripHasFlightSignal(trip))
      : mentionedTrips.length > 0
        ? mentionedTrips
        : destinationPool;
  // "5-6 хоногт... боломж байдаг уу?" — a trip-length ask. Narrow to tours of
  // that length WITHIN the destination/transport scope already computed
  // above; a destination with no trip that short still gets an answer (its
  // own trips), never silence or the unfiltered catalog. A live customer
  // asked this for a destination whose only matches ran 8-10 days, got those
  // unfiltered, said so explicitly, and got back the identical answer
  // (2026-10-02) — the day count was never read at all.
  const durationScopedTrips = requestedDuration
    ? scopedTrips.filter((trip) => tripMatchesRequestedDuration(trip, requestedDuration))
    : [];
  if (
    requestedDuration &&
    durationScopedTrips.length === 0 &&
    destinationTrips.length > 0 &&
    exactMentionedTrips.length === 0
  ) {
    const shortest = [...scopedTrips]
      .map((trip) => ({ trip, days: tripDurationDays(trip) }))
      .filter((row): row is { trip: TravelTrip; days: number } => row.days !== null)
      .sort((a, b) => a.days - b.days)[0];
    const requestedLabel = requestedDuration[0] === requestedDuration[1]
      ? `${requestedDuration[0]} өдрийн`
      : `${requestedDuration[0]}-${requestedDuration[1]} өдрийн`;
    const destinationLabel = queryNamedPlaces(text, destinationTrips).places[0] || "Энэ";
    const shortestDuration = shortest && !isGenericConfirmationText(shortest.trip.duration_text)
      ? shortest.trip.duration_text
      : shortest
        ? `${shortest.days} өдөр`
        : "";
    const nearest = shortest
      ? ` Хамгийн богино одоогийн хувилбар нь «${shortest.trip.route_name}» — ${shortestDuration}.`
      : "";
    return {
      reply: `${destinationLabel} чиглэлд ${requestedLabel} аялал одоогоор алга байна.${nearest}`,
      trip: null,
      brochure: null,
      mediaUrls: [],
    };
  }
  const candidateTrips =
    durationScopedTrips.length > 0
      ? durationScopedTrips
      : scopedTrips.length > 0
        ? scopedTrips
        : trips;
  const routeQueryWords = keywordTokens(text).filter((word) => !PROGRAM_ONLY_QUERY_WORDS.has(word));
  let directResolution: TripResolution = trips.length === 1
    ? { status: "verified", trip: trips[0], candidates: [] }
    : resolveTripFromUserMessage(text, trips, { allowLooseFallback: false });
  // The customer's words fit several tours. A single alias mention must not
  // override that: "<хот>" is registered as an alias of ONE tour but
  // is equally the name of two others, so narrowing to the alias holder is how a
  // customer asking for "<хот>" photos received the wrong tour's
  // poster — quoting a price 1,111,111₮ off. Ask, exactly as the price path does.
  // …unless the customer typed exactly one tour's full ROUTE NAME, which settles
  // it — that is a naming, not a guess. Deliberately NOT exactMentionedTrips:
  // that set also counts alias hits, and "<хот>" is registered as an
  // alias of one tour while being equally the name of two others, which is what
  // sent the wrong poster in the first place.
  const exactRouteNameTrips = trips.filter((trip) => {
    const name = normText(trip.route_name);
    return name.length >= 8 && query.includes(name);
  });
  // A length ask ("8 хоногийн хөтөлбөр") settles an otherwise-ambiguous
  // destination match itself when exactly one candidate is that length —
  // this runs against the resolver's own (unscoped) candidates, since this
  // check sits before scopedTrips/candidateTrips get a say below.
  if (directResolution.status === "ambiguous" && requestedDuration) {
    const byDuration = directResolution.candidates.filter((trip) =>
      tripMatchesRequestedDuration(trip, requestedDuration),
    );
    if (byDuration.length === 1) {
      directResolution = { status: "verified", trip: byDuration[0], candidates: [] };
    } else if (byDuration.length > 1) {
      directResolution = { status: "ambiguous", trip: null, candidates: byDuration };
    }
  }
  if (directResolution.status === "ambiguous" && exactRouteNameTrips.length !== 1) {
    return {
      reply: buildAmbiguousTripReply(uniqueTripsByRouteName(directResolution.candidates)),
      trip: null,
      brochure: null,
      mediaUrls: [],
    };
  }
  const canTrustDirectResolution =
    directResolution.status === "verified" &&
    (trips.length === 1 || routeQueryWords.length >= 2 || mentionedTrips.length > 0);
  const genericProgramMatches =
    !canTrustDirectResolution && mentionedTrips.length === 0 && candidateTrips.length > 1
      ? findTripMatches(text, candidateTrips)
      : [];
  if (genericProgramMatches.length > 1 && routeQueryWords.length <= 1) {
    return {
      reply: buildAmbiguousTripReply(uniqueTripsByRouteName(genericProgramMatches.map((match) => match.trip)).slice(0, 3)),
      trip: null,
      brochure: null,
      mediaUrls: [],
    };
  }
  const resolution = canTrustDirectResolution
    ? directResolution
    : resolveTripFromUserMessage(text, candidateTrips, { allowLooseFallback: false });
  if (resolution.status === "ambiguous") {
    return {
      reply: buildAmbiguousTripReply(uniqueTripsByRouteName(resolution.candidates)),
      trip: null,
      brochure: null,
      mediaUrls: [],
    };
  }
  if (resolution.status !== "verified") return null;
  const best = resolution.trip;

  // A program request does not request every hotel, fare and departure.
  const priceIntent = intentText.replace(/хөтөлбөр\p{L}*/giu, "");
  const summary = hasPriceIntent(priceIntent) ? buildTripSummaryLines(best, now) : "";
  const summaryBlock = summary ? `\n${summary}` : "";
  const brochure = getTripBrochureAsset(best);
  // The owner's call (2026-10-02): a link to the live trip page, not the PDF
  // file — it never goes stale, and the website page already shows the same
  // photos and itinerary the PDF would. Sent as plain text, no attachment.
  const websiteLink = getTripWebsiteLink(best);

  const wantsPicturesOnly =
    /зураг|zurag|photo|picture|пост(?:ер)?/i.test(intentText) &&
    !/хөтөлбөр|hutulbur|program|itinerary|өдөр\s*өдөр|day\s*by\s*day/i.test(intentText);
  if (wantsPicturesOnly) {
    if (websiteLink) {
      return {
        reply: `${best.route_name}${summaryBlock}\n${websiteLink}`,
        trip: best,
        brochure: null,
        mediaUrls: [],
      };
    }
    if (brochure) {
      return {
        reply: `${best.route_name}${summaryBlock}\nPDF хөтөлбөр хавсаргалаа.`,
        trip: best,
        brochure,
        mediaUrls: [],
      };
    }
    if (isPosterLinkedTrip(best)) {
      return {
        reply: TRIP_MEDIA_UNAVAILABLE_SILENT,
        trip: best,
        brochure: null,
        mediaUrls: [],
      };
    }
    const photoUrls = tripGeneralPhotoUrls(best);
    if (photoUrls.length > 0) {
      return {
        reply: buildShortMediaReply(best),
        trip: best,
        brochure: null,
        mediaUrls: photoUrls,
      };
    }
    return {
      reply: TRIP_MEDIA_UNAVAILABLE_SILENT,
      trip: best,
      brochure: null,
      mediaUrls: [],
    };
  }

  if (websiteLink) {
    return {
      reply: `${best.route_name}${summaryBlock}\n${websiteLink}`,
      trip: best,
      brochure: null,
      mediaUrls: [],
    };
  }

  if (brochure) {
    return {
      reply: `${best.route_name}${summaryBlock}\nPDF хөтөлбөр хавсаргалаа.`,
      trip: best,
      brochure,
      mediaUrls: [],
    };
  }

  if (isPosterLinkedTrip(best)) {
    return {
      reply: TRIP_MEDIA_UNAVAILABLE_SILENT,
      trip: best,
      brochure: null,
      mediaUrls: [],
    };
  }

  const mediaUrls = getTripProgramMediaUrls(best);
  const itineraryLines = mediaUrls.length > 0 ? [] : getTripItineraryLines(best);

  if (mediaUrls.length > 0) {
    return {
      reply: `${best.route_name}${summaryBlock}\nХөтөлбөрийн зураг хавсаргалаа.`,
      trip: best,
      brochure: null,
      mediaUrls,
    };
  }

  if (itineraryLines.length > 0) {
    const full = replyPreferences(intentText).full || /өдөр\s*өдөр|day\s*by\s*day/i.test(intentText);
    const days = Array.isArray(best.extra?.itinerary_days) ? best.extra.itinerary_days : [];
    const highlights = days.flatMap((day) => {
      const title = day && typeof day === "object" ? (day as Record<string, unknown>).title : null;
      return typeof title === "string" && title.trim() ? [title.trim()] : [];
    }).slice(0, 2);
    return {
      reply: [best.route_name, summary, ...(full ? itineraryLines : highlights.length ? highlights.map((line) => `• ${line}`) : itineraryLines.slice(0, 2))].filter(Boolean).join("\n"),
      trip: best,
      brochure: null,
      mediaUrls: [],
    };
  }

  // The customer asked SPECIFICALLY for pictures. Every active trip stores its
  // photos in the top-level photo_urls column, NOT in the extra.program_images
  // that getTripProgramMediaUrls reads above — so send those. Bug (found
  // 2026-07-22 probing the live demo/webhook): without this, "X аяллын зураг"
  // for a trip that HAS photos fell straight through to the silent branch
  // below, so a customer asking for pictures of a trip that has pictures got
  // silence + a staff handoff on all 14 photo trips.
  const wantsPicturesOnlyFallback =
    /зураг|zurag|photo|picture|пост(?:ер)?/i.test(intentText) &&
    !/хөтөлбөр|hutulbur|program|itinerary|өдөр\s*өдөр|day\s*by\s*day/i.test(intentText);
  if (wantsPicturesOnlyFallback) {
    const photoUrls = tripGeneralPhotoUrls(best);
    if (photoUrls.length > 0) {
      return {
        reply: `${best.route_name}${summaryBlock}\nЗураг хавсаргалаа.`,
        trip: best,
        brochure: null,
        mediaUrls: photoUrls,
      };
    }
    // Genuinely no photos AND no brochure. Policy (owner): what the bot cannot
    // provide, it does not talk around — stay silent, staff answers from the
    // Meta inbox. The token below matches the no-data silence patterns, so both
    // the webhook and the demo suppress it and log the handoff identically.
    return {
      reply: TRIP_MEDIA_UNAVAILABLE_SILENT,
      trip: best,
      brochure: null,
      mediaUrls: [],
    };
  }

  // A PROGRAM question without stored assets still gets answered with what IS
  // known, and says nothing about pictures. The old "зураг системд ороогүй"
  // footnote was noise for the customer and, worse, pattern-matched the
  // no-data silence rule, which suppressed the entire correct answer.
  return {
    reply: summary ? `${best.route_name}${summaryBlock}` : TRIP_MEDIA_UNAVAILABLE_SILENT,
    trip: best,
    brochure: null,
    mediaUrls: [],
  };
}

/**
 * Did the customer type a word of the ended trip's name that no open trip's name holds (word by word, a
 * travel-mode word never counts)? Then the customer means the ended trip, not its open look-alike.
 */
function namesEndedTripAlone(text: string, ended: TravelTrip, open: TravelTrip[]): boolean {
  const same = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
  const held = open.flatMap((trip) => getTripNameHaystack(trip).split(/\s+/).filter(Boolean));
  const typed = normText(text).split(/\s+/).filter(Boolean);
  const distinct = getTripNameHaystack(ended).split(/\s+/)
    .filter((word) => word.length >= 4 && !/\d/.test(word) && !isAttributeWord(word) && !held.some((other) => same(other, word)));
  return distinct.some((word) => typed.some((said) => same(said, word)));
}

/**
 * A trip auto-archives once every departure date has passed (see
 * sanitizeTripScheduleForCurrentDate in travelDb.ts) — it disappears from the
 * website and from the catalogue the bot's own matchers search. Without this,
 * a customer naming that trip by name gets silence or a generic fallback,
 * indistinguishable from the bot simply not knowing the tour at all. Called
 * only once the active catalogue has already failed to match, against a
 * caller-supplied archived-only list — never mixed into the main trips array,
 * so nothing else in the fast-path pipeline can see or answer from it.
 */
export function buildArchivedTripNotice(
  text: string,
  archivedTrips: TravelTrip[],
  /**
   * The open catalogue. When the customer's words already name an open trip (or several), the answer is
   * about those, never about an ended trip that shares a word with them. Live since 2026-11-11: 18 of 44
   * open trip names typed in full were answered with "<another, ended trip> is inactive". Omitted only
   * where the caller has already established that no open trip matched.
   */
  activeTrips?: TravelTrip[],
): { reply: string; trip: TravelTrip } | null {
  const unavailable = archivedTrips.filter(
    (trip) =>
      trip.status === "archived" &&
      (
        (trip.extra as Record<string, unknown> | undefined)?.archived_reason ===
          "all_departure_dates_passed" ||
        (trip.extra as Record<string, unknown> | undefined)?.archived_reason ===
          "no_departure_dates" ||
        // A trip sold on request until a deadline that has passed has ended the same way.
        (trip.extra as Record<string, unknown> | undefined)?.archived_reason ===
          "request_window_passed"
      ),
  );
  if (unavailable.length === 0) return null;
  // The trip is named by its full name, an alias or the part of its name the customer uses
  // ("Манжуурын аялал" for "<ХОТ>-ын … АЯЛАЛ"): the resolver verifies ONE trip, the same strength that
  // picks an active trip. Several ended trips sharing the word, or a word they only resemble, name none.
  const resolution = resolveTripFromUserMessage(text, unavailable, {
    allowLooseFallback: false,
    includeArchived: true,
  });
  if (resolution.status !== "verified") return null;
  // The open catalogue answers first (an open trip typed in full must never be called "inactive" because an ended
  // trip shares a word with it) - unless the customer typed a word that ONLY the ended trip's name holds
  // ("<city> НАМРЫН аялал 2097": the ended trip itself, whose open sibling shares the city).
  // A place typed that the ended trip does not hold («<A> <B> <C> <D>», ended without <D>) is not that trip's name (12-28).
  if (activeTrips?.length) {
    const open = resolveTripFromUserMessage(text, activeTrips, { allowLooseFallback: false, includeSoldOut: true });
    if (open.status !== "not_found" && (!namesEndedTripAlone(text, resolution.trip, activeTrips) || placesMissingIn(text, resolution.trip))) return null;
  }
  const reason = (resolution.trip.extra as Record<string, unknown> | undefined)?.archived_reason;
  // Owner, 2026-11-22: the trip "has ended", and a group of ten or more can still go on it on a date they choose.
  // The handlers answer with the full ended-trip reply (endedTrip.ts: the open trips of the same direction last);
  // this short form is the catalogue listing's.
  const status = reason === "no_departure_dates" ? NEVER_DATED_LINE : ENDED_TRIP_MARKER;
  return {
    trip: resolution.trip,
    reply: `${resolution.trip.route_name} — ${status}.\n${ENDED_TRIP_GROUP_LINE}`,
  };
}

// Re-exported so travelFastPaths.ts (and any consumer importing straight
// from this module) can still reach the brochure-asset type/helper that
// conceptually belongs to "program" but physically lives in the search
// module to avoid a circular import (findLooseTripMatch also needs it).
export { getTripBrochureAsset };
export type { ProgramAsset };
