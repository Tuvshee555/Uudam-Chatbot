/**
 * Some trips price children by the year they were born in. A 12-year-old may have been born in either of two years, and
 * when the fare line runs between them the family got every fare and no total (chats of 2026-12-26..29). Both totals are
 * said, each with its year; nothing is guessed. A birth year the customer typed is exact and never comes here.
 */
import type { TravelTrip } from "./travelTypes";
import type { RequestedPassenger, TripSelection } from "./tripRequest";
import { normalizeTripOffers, resolveTripOffer } from "./tripOffers";

const possibleYears = (age: number, now: Date): [number, number] => [now.getUTCFullYear() - Math.floor(age), now.getUTCFullYear() - Math.floor(age) - 1];

/** The travellers whose age alone cannot say which birth-year fare they pay. */
export function undecidedByBirthYear(trip: TravelTrip, passengers: RequestedPassenger[], now: Date): RequestedPassenger[] {
  const tiers = normalizeTripOffers(trip, now).flatMap((offer) => offer.fares).flatMap((fare) => fare.ageBand?.unit === "birth_year" ? [fare.ageBand] : []);
  if (!tiers.length) return [];
  const tierOf = (year: number) => tiers.filter((tier) => year >= tier.min && year <= tier.max).map((tier) => `${tier.min}-${tier.max}`).sort().join();
  return passengers.filter((passenger) => passenger.age !== undefined && passenger.age < 18 && passenger.birthYear === undefined && passenger.ageUnit !== "month"
    && tierOf(possibleYears(passenger.age, now)[0]) !== tierOf(possibleYears(passenger.age, now)[1]));
}

/** «12 настай хүүхэд 2014 онд төрсөн бол нийт …₮, 2013 онд төрсөн бол нийт …₮.», or the one question that decides it. */
export function birthYearTotals(trip: TravelTrip, selection: TripSelection, party: RequestedPassenger[], dates: string[], now: Date): string | null {
  const undecided = undecidedByBirthYear(trip, party, now);
  const ages = [...new Set(undecided.map((passenger) => passenger.age!))];
  if (!ages.length || !dates.length) return null;
  if (ages.length > 1) return `${ages.join(", ")} настай хүүхдүүд хэдэн онд төрсөн бэ?`;
  const totals = possibleYears(ages[0], now).map((birthYear) => {
    const passengers = party.map((passenger) => undecided.includes(passenger) ? { ...passenger, birthYear } : passenger);
    const sums = new Set(dates.map((date) => {
      const offer = resolveTripOffer(trip, { date, hotel: selection.hotel, packageId: selection.package, passengers }, now);
      return offer.status === "ready" && offer.offer.currency === "MNT" && offer.offer.total?.kind === "exact" ? offer.offer.total.amount : null;
    }));
    const [sum] = sums;
    return sums.size === 1 && sum ? { birthYear, sum: `${sum.toLocaleString("en-US")}₮` } : null;
  });
  const [later, earlier] = totals;
  if (!later || !earlier) return null;
  if (later.sum === earlier.sum) return `Нийт: ${later.sum}`;
  return `${ages[0]} настай хүүхэд ${later.birthYear} онд төрсөн бол нийт ${later.sum}, ${earlier.birthYear} онд төрсөн бол нийт ${earlier.sum}.`;
}
