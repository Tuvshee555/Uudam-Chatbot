type ItineraryDayLike = {
  title?: unknown;
  description?: unknown;
};

// «УБТЗ» is the Ulaanbaatar railway (its station is where a train trip ends, a real file 2026-12-05).
const ULAANBAATAR = /улаанба+тар|улаан\s*баатар|(?:^|\s|[-–—→])уб(?:тз)?(?=$|\s|[-–—→.,])|chinggis\s*khaan|чингис\s*хаан/i;
// «Улаанбаатар хотоос эхэлнэ. /Унтлагын плацкарт/» (a real file, 2026-12-05): the trip starts there, in a sleeper.
// «…вокзал цугларч, Замын-Үүд чиглэлийн галт тэргэнд суууна» (a real file, 2026-12-06): gathering at the station and
// boarding, typed with a double «уу», is the start too.
const OUTBOUND_TRAVEL = /нис|хөөр|х[өо]д|мордох|яв|зорин|гарна|сууж|суугаад|суу+на|цугл|оч|эхэл|плацкарт|departure|depart/i;
const RETURN_TRAVEL = /буц|ир|хүрэлцэн|бууж|газар|өндөрл|дуус|эх орон|хөөр|return|arriv|land/i;

// "УБ-Замын үүд галт тэрэг": a day written as a route out of Ulaanbaatar and its vehicle, with no verb. Read as no
// start, the house train day was put in front of the file's own and a 10-day trip became 11 (a real file, 2026-12-02).
const ROUTE_FROM_HOME = /^\s*(?:улаанба+тар|улаан\s*баатар|уб)(?:\s+хот)?\s*[-–—→]\s*\p{L}/iu;
const VEHICLE = /галт\s*тэрэг|автобус|нислэг|онгоц/iu;

function value(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function hasUlaanbaatar(value: string): boolean {
  return ULAANBAATAR.test(value);
}

export function itineraryStartsInUlaanbaatar(day: ItineraryDayLike | undefined): boolean {
  if (!day) return false;
  const title = value(day.title);
  const description = value(day.description);
  if (ROUTE_FROM_HOME.test(description) && VEHICLE.test(description)) return true;
  return hasUlaanbaatar(`${title} ${description}`) && OUTBOUND_TRAVEL.test(description);
}

export function itineraryEndsInUlaanbaatar(day: ItineraryDayLike | undefined): boolean {
  if (!day) return false;
  const title = value(day.title);
  const description = value(day.description);
  const explicitArrival = hasUlaanbaatar(description) && RETURN_TRAVEL.test(description);
  const homewardArrival = hasUlaanbaatar(title) && /эх орон|home/i.test(description) && RETURN_TRAVEL.test(description);
  return explicitArrival || homewardArrival;
}
