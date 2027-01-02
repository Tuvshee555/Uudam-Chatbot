/**
 * Days, months and short verbs the way customers type them on a phone, written the way the date rules read them
 * (chats of 2026-12-29 .. 2027-01-02: «1:4 nd», «01r sarin 04-08nii», «2 sariin 5 6nd», «Jan 4», «1/5dotor» were read as
 * another day, as a whole month or as nothing). Only spellings that can be nothing else. Part of customerSpelling.ts.
 */
const MONTHS: Array<[string, number]> = [["jan(?:uary)?", 1], ["feb(?:ruary)?", 2], ["mar(?:ch)?", 3], ["apr(?:il)?", 4], ["may", 5], ["june?", 6],
  ["july?", 7], ["aug(?:ust)?", 8], ["sept?(?:ember)?", 9], ["oct(?:ober)?", 10], ["nov(?:ember)?", 11], ["dec(?:ember)?", 12]];
const MONTH = "(1[0-2]|0?[1-9])", DAY = "(3[01]|[12]\\d|0?[1-9])";
const ON_DAY = "(?:нд|ны|ний|nd|nii|nii?h|ni)(?!\\p{L})";
const SHAPES: Array<[RegExp, string]> = [
  // «1:4 nd» is a date; «10:30 нд нисэх үү» a clock time, so two digits after the colon need «… аялал» right behind.
  [new RegExp(`(?<![\\d.:/-])${MONTH}:([1-9])(?=\\s*-?\\s*${ON_DAY})`, "giu"), "$1/$2"],
  [new RegExp(`(?<![\\d.:/-])${MONTH}:(3[01]|[12]\\d)(?=\\s*-?\\s*${ON_DAY}(?:\\s+(?:gar|yav|yaw|гар|яв)\\p{L}*)?\\s+(?:a[iy]a?l|аял))`, "giu"), "$1/$2"],
  // «01r sarin 04-08nii», «1-r sariin 5».
  [new RegExp(`(?<![\\d./-])${MONTH}\\s*-?\\s*[rр]\\s*(?:sar(?:iin|in|yn|un|nii)?|сар(?:ын|ийн)?)\\s*(?=\\d)`, "giu"), "$1 сарын "],
  [new RegExp(`(?<![\\d./-])${MONTH}\\s*sar(?:iin|in|yn|un|nii)\\s*(?=\\d{1,2}\\s*-\\s*\\d)`, "giu"), "$1 сарын "],
  // «2 sariin 5 6nd»: two days of that month. «2 sariin 5 6 hun» is a day and a head count.
  [new RegExp(`(?<![\\d./-])${MONTH}\\s*-?\\s*(?:sar(?:iin|in|yn|un)|сарын)\\s*${DAY}\\s+${DAY}(?=\\s*-?\\s*${ON_DAY})`, "giu"), "$1 сарын $2,$3"],
  // «1/4s garah aylal»: leaving on that day; «1/10-с явах боломжтой» is from that day on and stays.
  [new RegExp(`(?<![\\d./-])${MONTH}([./])${DAY}[sс]\\s+(?=(?:gar(?:ah|x)|гарах)\\s+(?:[\\p{L}\\d]+\\s+){0,3}(?:a[iy]a?l|аял))`, "giu"), "$1$2$3 "],
  // «1sar garad», «1 сар гараад»: once January has begun.
  [new RegExp(`(?<![\\d./-])${MONTH}\\s*-?\\s*(?:sar|сар)\\s+(?:gara+d|гараад)(?!\\p{L})`, "giu"), "$1 сард"],
  // «garx», «yavx», «yavhar», «yavmar».
  [/(?<!\p{L})(gar|yav|yaw|och)x(?!\p{L})/giu, "$1ah"],
  [/(?<!\p{L})ya[vw](?:har|mar|aar)(?!\p{L})/giu, "yavah"],
  [/(?<!\p{L})b(?:ai)?[xh]g[uvy]i?(?!\p{L})/giu, "baihgui"],
  // «1 сарын дундуур юму хойгуур»: from the middle of the month on.
  [/(\d{1,2})\s*сарын\s+дундуур\s+(?:юм\s?уу?|эсвэл)\s+(?:хойгуур|сүүлээр)(?!\p{L})/giu, "$1 сарын 11-30"],
  // «Unuudriin <place> aylal», «unuudur garah».
  // Not «unuudur ajillaj bga uu»: doing something else today.
  [/(?<!\p{L})[uo]n[uo]{1,2}d[uo]?r(?:(?:iin|in)(?=\s(?:.*\s)?a[iy]a?l)|(?=\s+(?:gara?[hx]|ya?[vw]a?[hx])))(?!\p{L})/giu, "өнөөдөр"],
  // «3- tom hun», «Bid 5 laa yavah ba», «Бид 5уулаа»: how many go.
  [/(?<![\d./-])(\d{1,2})\s*-\s+(?=(?:tom|том|hun|хүн|huuhed|хүүхэд)(?!\p{L}))/giu, "$1 "],
  [/(?<!\p{L})(?:bid|бид)\s+(\d{1,2})(?:\s*(?:laa|лаа|uulaa|уулаа|үүлээ))?(?=\s+(?:ya?[vw]|яв|hyam|хямд|бол|bol)|\s*[.!?]*\s*$)/giu, "бид $1 хүн"],
  // «12 хүн аялалд явах», «6 hun aylald yavna»: only how many go.
  [/^(\s*\d{1,2}\s*(?:том\s*)?(?:хүн|hun))\s+(?:аялалд|a[iy]a?lald)\s+(явах|явна|явъя|yavah|yavna)(?=\s*[.!]*\s*$)/iu, "$1 $2"],
  // «<Place> aylal nislegtein hd we».
  [/(?<!\p{L})nisl[ei]gt[ei]i?n(?!\p{L})/giu, "nislegtei"],
  // «2 huni zardal hed vve».
  [/(?<=\d\s*)huni{1,2}(?!\p{L})/giu, "хүний"],
  // Not «Тэнд зардал хэд хэрэгтэй вэ» nor «nemelt zardal»: the fare does not answer those.
  [/(?<=^\s*|(?:хүний|аяллын|a[iy]a?l+iin|a[iy]a?laliin)\s+)(?:zardal|зардал)\s+(?=(?:hed|хэд|xed)(?:\s*(?:ve|we|vve|вэ|бэ))?\s*[?!.]*\s*$)/giu, "үнэ "],
  [/(?<!\p{L})vve(?!\p{L})/giu, "ve"],
  // «Hutulbur vzie», «uziye».
  [/(?<!\p{L})[uv]zi?[yi]?[ey]+(?!\p{L})/giu, "үзье"],
  // «хөтөлбөрөө явуулаач», «hutulburuu yvuulaach»: the programme, asked for politely.
  [/(?<!\p{L})(?:хөтөлбөр(?:өө|ийгөө|ийгээ)|h[uo]t[uo]lb[uo]r(?:uu|oo|iigoo|iigee))\s+(?=(?:явуул|илгээ|ya?[vw]uul|ilgee)\p{L}*)/giu, "хөтөлбөр "],
  [/(?<!\p{L})y[vw]uul(aa?ch|na\s*uu|ya|j)(?!\p{L})/giu, "yavuul$1"],
  // «1 хүүхэд/13настай/»: the age between slashes is that child's.
  [/(?<=(?:хүүхэд|huuhed))\s*[/]\s*(\d{1,2})\s*(?:настай|нас|nastai|nas)\s*[/]?/giu, " $1 настай"],
  // «duursenuu», «дүүрсэнүү».
  [/(?<!\p{L})(duurs[ae]n|d[vu]{1,2}rs[ae]n|дүүрсэн)\s?(?:uu|u|vv|үү|уу)(?!\p{L})/giu, "дүүрсэн үү"],
  // «sonirhii», «burtguulj», «zahialga hiilgeh».
  [/(?<!\p{L})sonir[hx]i{1,2}(?!\p{L})/giu, "sonirhoj baina"],
  [/(?<!\p{L})delgere?n?g[uv]?[iy]+(?!\p{L})/giu, "дэлгэрэнгүй"],
  [/(?<!\p{L})(?:hyamfral|hyamrdal|hyamdrl|hymdral|hyamdarl|hyamdal)(?!\p{L})/giu, "hyamdral"],
  // «Эмнэлгийн үзлэг оношилгоотой аялал», «бүтэн биеийн оношилгоо»: what the trips call «шинжилгээтэй».
  [/(?<!\p{L})(?:эмнэлгийн\s+)?(?:үзлэг[,\s]+(?:ба\s+|болон\s+)?)?онош[иь]?лгоо(той|нд|ны)?(?!\p{L})/giu, "шинжилгээтэй"],
];

const SINGLE_DAY_COMMA = /(?<![\d.,/-])(1[0-2]|[1-9]),([1-9])(?=\s*-?\s*(?:нд|nd)(?!\p{L}))/gu;
/** «1,4 нд» typed in January: the 4th. In another month the two numbers may be two days. */
const thisMonthsDay = (text: string, now: Date): string => text.replace(SINGLE_DAY_COMMA, (whole, month: string, day: string) => {
  const [, thisMonth, today] = new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10).split("-").map(Number);
  return Number(month) === thisMonth && Number(day) >= today ? `${month}/${day}` : whole;
});

/** «1/5dotor», «1 сарын 5 дотор»: from today to that day. */
const WITHIN = new RegExp(`(?<![\\d./-])${MONTH}(?:\\s*[./]\\s*|\\s*(?:сарын|sariin|sarin)\\s*)${DAY}\\s*-?\\s*(?:ны|ний|nii|ni)?\\s*(?:дотор|dotor)(?!\\p{L})`, "giu");
const untilThatDay = (text: string, now: Date): string => text.replace(WITHIN, (whole, month: string, day: string) => {
  const [, thisMonth, today] = new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10).split("-").map(Number);
  return Number(month) === thisMonth && Number(day) <= today ? whole : `${thisMonth}/${today}-${Number(month)}/${Number(day)}`;
});

/** «Feb 3 huuhed», «Jan 15-20», «Feb 5 honogiin aylal»: the number counts people or days, or opens a range. */
const NOT_A_DAY = "\\s*[-–]\\s*\\d|\\s*(?:hun|хүн|tom|том|huuh|хүүх|nyarai|нярай|adult|child|kid|pax|people|person|өдрийн|udriin|odriin|өдөртэй|хоног|honog|шөнө|shono|nas|нас)";

export function readableDates(text: string, now: Date): string {
  let read = text;
  for (const [name, month] of MONTHS) {
    // «Jan 4», «4 Jan»; «may» alone is also how «may be» starts, so a day must stand beside it.
    read = read.replace(new RegExp(`(?<![\\p{L}\\d])${name}\\.?\\s+${DAY}(?![\\d:])(?!${NOT_A_DAY})(?:\\s*(?:өдөр|udur|odor)(?:\\s+(?:нь|ni))?(?!\\p{L}))?`, "giu"), `${month} сарын $1-нд`)
      .replace(new RegExp(`(?<![\\d./-])${DAY}\\s+${name}(?!\\p{L})`, "giu"), `${month} сарын $1-нд`);
  }
  for (const [typed, plain] of SHAPES) read = read.replace(typed, plain);
  return untilThatDay(thisMonthsDay(read, now), now);
}
