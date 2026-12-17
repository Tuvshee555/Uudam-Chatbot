/**
 * A trip's page: the WORDS only, white on nothing. The photo is drawn under them afterwards (photo.ts), over the whole
 * page, once this page has said where the words stand.
 *
 * Owner, 2026-12-13: "photo should be full picture ... text should be over the photo, not in some white box". So: no
 * panel, no box, no second colour. One typeface; the name and the price are the two things read first.
 *
 * Messenger's album shows the middle square of each picture, small: the name and the price stand in it on every trip.
 */
import type { PageFare, PageMonth, PagePrice, TripCardContent } from "./content";

export const PAGE_WIDTH = 1080;
export const PAGE_HEIGHT = 1920;
/** The finished picture is this many times larger than the layout: 1440x2560. */
export const PAGE_SCALE = 4 / 3;
const FOOT = 64;
/** The words never start higher than this: Messenger's square begins at 420, and the photo needs its room. */
const HIGHEST_TOP = 468;

export type PageAssets = { font: string; mark: string };

const esc = (value: string): string => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
/** A dash stays with the word before it; a code or a date written with dashes does not break in the middle. */
const unbroken = (value: string): string => esc(value).replace(/ ([-–—]) /gu, "\u00a0$1 ").replace(/\d+-\d\S*/gu, (code) => code.replace(/-/gu, "\u2011"));
const money = (price: PagePrice): string => `<span class="m">${esc(price.amount)}${price.from ? "<i>-өөс</i>" : ""}</span>`;
const figure = (price: PagePrice | null): number => Number((price?.amount ?? "").replace(/\D/gu, "")) || 0;
const same = (a: PagePrice | null, b: PagePrice | null): boolean => a?.amount === b?.amount && a?.from === b?.from;

/** «12 сар 19, 26»; with `words` (every row has one date) «12 сарын 19». */
function monthLine(month: PageMonth, words: boolean): string {
  const year = month.year ? `${esc(month.year)} оны ` : "";
  const days = month.days.map((day, index) => `<u>${esc(day)}${index < month.days.length - 1 ? "," : ""}</u>`).join(" ");
  return `<span class="d${words ? " one" : ""}"><i>${year}${esc(month.month)} ${words ? "сарын" : "сар"}</i> <b>${days}</b></span>`;
}
const oneDay = (months: PageMonth[]): boolean => months.length === 1 && months[0].days.length === 1;
const saleNote = (fare: PageFare): string => fare.sale ? `<span class="sale">${esc(fare.sale)}</span>` : "";

function fareBlock(content: TripCardContent): string {
  if (content.soldOut) return `<p class="price full">Суудал дүүрсэн</p>`;
  const rows = content.fares.filter((fare) => fare.adult || fare.months.length || fare.label);
  const ages = content.childAges ? ` ${esc(content.childAges)}` : "";
  const loose = content.dates.length ? `<div class="cells"><div class="cell"><h3>Гарах өдөр</h3>${content.dates.map((month) => monthLine(month, oneDay(content.dates))).join("")}</div></div>` : "";
  const schedule = content.schedule ? `<p class="when">${esc(content.schedule)}</p>` : "";
  const notes: string[] = [];
  let hero = "";
  let body = "";

  const priced = rows.filter((fare) => figure(fare.adult));
  const low = priced.reduce<PagePrice | null>((best, fare) => !best || figure(fare.adult) < figure(best) ? fare.adult : best, null);
  // A room's price stands in the table, under its own heading: large and alone it would read as one person's.
  if (low && !rows.some((fare) => fare.label)) hero = `<p class="price">${money({ amount: low.amount, from: priced.some((fare) => figure(fare.adult) > figure(low) || fare.adult!.from) })}</p>`;

  if (rows.length === 1 && !rows[0].label) {
    const [fare] = rows;
    const cells: string[] = [];
    if (fare.months.length) cells.push(`<div class="cell"><h3>Гарах өдөр</h3>${fare.months.map((month) => monthLine(month, oneDay(fare.months))).join("")}${saleNote(fare)}</div>`);
    // A price that is no figure («Үнэгүй»-like words) has no large line: it keeps its label.
    if (fare.adult && !hero) cells.push(`<div class="cell"><h3>${esc(content.priceLabel)}</h3>${money(fare.adult)}</div>`);
    if (fare.child && !content.childBands) cells.push(`<div class="cell"><h3>Хүүхэд${ages}</h3>${money(fare.child)}</div>`);
    body = `${fare.months.length ? "" : schedule}${cells.length ? `<div class="cells">${cells.join("")}</div>` : ""}`;
  } else if (rows.length) {
    // One child price for every date is one line, not a column.
    const sameChild = rows.every((fare) => fare.child && same(fare.child, rows[0].child));
    const oneChild = !content.childBands && sameChild;
    const kids = !sameChild && rows.some((fare) => fare.child);
    const words = rows.every((fare) => !fare.label && oneDay(fare.months));
    const heads = `<h3>${rows.every((fare) => fare.label) ? "" : "Гарах өдөр"}</h3><h3 class="r">${esc(content.priceLabel)}</h3>${kids ? `<h3 class="r">Хүүхэд</h3>` : ""}`;
    const lines = rows.map((fare) => `<div class="ds">${fare.label ? `<b class="label">${esc(fare.label)}</b>` : fare.months.map((month) => monthLine(month, words)).join("")}${saleNote(fare)}</div>`
      + `<div class="r a">${fare.adult ? money(fare.adult) : ""}</div>${kids ? `<div class="r k">${fare.child ? money(fare.child) : ""}</div>` : ""}`).join("");
    body = `<div class="fares${kids ? "" : " nokid"}${words ? " one" : ""}">${heads}${lines}</div>${rows.some((fare) => fare.months.length) ? "" : schedule}`;
    if (oneChild) notes.push(`Хүүхэд${ages} <span class="nb">${esc(rows[0].child!.amount)}${rows[0].child!.from ? "-өөс" : ""}</span>`);
    else if (ages && kids && !content.childBands) notes.push(`Хүүхэд${ages}`);
  } else body = schedule;

  // Each age band with its own price: a child of one age is not told the price of another.
  if (content.childBands) notes.push(`Хүүхэд ${content.childBands.map((band) => `${esc(band.ages)} <span class="nb">${esc(band.price.amount)}${band.price.from ? "-өөс" : ""}</span>`).join(" · ")}`);
  if (content.infant) notes.push(`Нярай <span class="nb">${esc(content.infant)}</span>`);
  if (content.dependsOn) notes.push(esc(content.dependsOn));
  return `${hero}${body}${loose}${notes.length ? `<p class="note">${notes.map((note) => `<span>${note}</span>`).join("")}</p>` : ""}`;
}

const programme = (content: TripCardContent): string => !content.days.length ? "" : `<h3 class="plan">Хөтөлбөр</h3><ol class="days">${content.days
  .map((day) => `<li><b>${day.from}${day.to > day.from ? `–${day.to}` : ""}</b><span>${unbroken(day.title)}</span></li>`).join("")}</ol>`;

// --b body, --h name, --p price, --g gap, --l line height, --q space between fares: FIT_PAGE sets them.
const CSS = `*{box-sizing:border-box;margin:0;padding:0}
html,body{background:transparent}
body{font-family:Page,sans-serif;color:#fff;-webkit-font-smoothing:antialiased}
i,u{font-style:normal;text-decoration:none}
.page{position:relative;width:${PAGE_WIDTH}px;height:${PAGE_HEIGHT}px;overflow:hidden;--b:42;--h:88;--p:120;--g:34;--l:1.32;--q:.3}
.mark{position:absolute;left:58px;top:56px;height:132px;filter:drop-shadow(0 0 10px rgba(0,0,0,.4))}
.t{position:absolute;left:60px;right:60px;bottom:${FOOT}px;text-shadow:0 1px 3px rgba(0,0,0,.35),0 0 28px rgba(0,0,0,.28)}
.len{font-size:calc(var(--b)*1.06px);line-height:1.3;font-weight:600;padding-right:180px}
h1{font-size:calc(var(--h)*1px);line-height:1.04;font-weight:800;letter-spacing:-.028em;text-wrap:balance;overflow-wrap:break-word;margin-top:calc(var(--h)*.163px + 9px)}
.price{font-size:calc(var(--p)*1px);line-height:1;font-weight:800;letter-spacing:-.04em;margin-top:calc(var(--h)*.163px + var(--p)*.183px - 5px);white-space:nowrap}
.price i{font-size:.4em;letter-spacing:-.01em;font-weight:600;margin-left:.1em}
.price.full{font-size:calc(var(--p)*.74px);letter-spacing:-.03em}
h3{font-size:36px;line-height:1.25;font-weight:500;color:#e9eef2}
.fares,.cells,.when{margin-top:calc(var(--p)*.17px - 3px)}
.fares{display:grid;grid-template-columns:1fr auto auto;column-gap:34px;row-gap:calc(var(--b)*var(--q)*1px);font-size:calc(var(--b)*1px);line-height:var(--l);font-variant-numeric:tabular-nums}
.fares.one{row-gap:calc(var(--b)*.1px)}.fares>h3{margin-bottom:calc(var(--b)*-.16px)}.fares.one>h3{margin-bottom:0}
.fares.nokid{grid-template-columns:fit-content(64%) max-content;column-gap:64px}
.r{text-align:right;white-space:nowrap}.label{font-weight:600}
.d{display:grid;grid-template-columns:minmax(3.75em,max-content) 1fr;column-gap:.3em}.d.one{display:block;white-space:nowrap}
.d i{font-weight:500;white-space:nowrap}.d b{font-weight:700;text-wrap:balance}.d u{white-space:nowrap}
.sale{display:block;font-size:36px;line-height:1.2;font-weight:700}
.a{font-weight:700}.k{font-weight:500}
.m{white-space:nowrap}.r .m i,.cell .m i{font-size:36px;font-weight:500}
.cells{display:flex;flex-wrap:wrap;gap:calc(var(--g)*.5px) 72px}
.cells .d,.cells .m{font-size:calc(var(--b)*1.16px);line-height:1.3;font-weight:700}.cells .one i{font-weight:700}
.when{font-size:calc(var(--b)*1.05px);line-height:1.3;font-weight:600;text-wrap:balance}
.note{font-size:36px;line-height:1.35;font-weight:500;color:#e9eef2;margin-top:10px;display:flex;flex-wrap:wrap;column-gap:36px}.nb{white-space:nowrap}
.plan{margin-top:calc(var(--g)*1.1px)}
.days{list-style:none;display:grid;grid-template-columns:minmax(1.2em,max-content) 1fr;column-gap:.72em;margin-top:2px;font-size:calc(var(--b)*1px);line-height:var(--l)}
.days li{display:contents}.days b{font-weight:800;white-space:nowrap}.days span{font-weight:500}
footer{margin-top:calc(var(--g)*1.15px);display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;column-gap:40px}
.tel{display:flex;gap:44px;font-size:60px;line-height:1.15;font-weight:800;letter-spacing:-.025em;white-space:nowrap}
.site{font-size:38px;line-height:1.3;font-weight:600}`;

export function tripPageHtml(content: TripCardContent, assets: PageAssets): string {
  return `<!doctype html><html lang="mn"><head><meta charset="utf-8"><style>@font-face{font-family:Page;src:url(${assets.font});font-weight:200 800}
${CSS}</style></head><body><section class="page"><img class="mark" src="${assets.mark}" alt="">
<div class="t"><p class="len">${esc(content.duration) || "&nbsp;"}</p><h1>${unbroken(content.title)}</h1>
${fareBlock(content)}${programme(content)}
<footer><div class="tel">${content.phones.slice(0, 2).map((phone) => `<span>${esc(phone)}</span>`).join("")}</div>${content.site ? `<p class="site">${esc(content.site)}</p>` : ""}</footer>
</div></section></body></html>`;
}

/** One rectangle of the page, in its own pixels. */
export type Box = { x: number; y: number; w: number; h: number };
export type PageLayout = {
  /** Where the words begin; the photo is free above it. */
  top: number;
  /** The baseline of the first line: the trip's number in a list stands on it (listNumber.ts). */
  baseline: number;
  words: Box[];
  /** What does not fit, for the log; normally empty. */
  spill: string;
};

/**
 * Runs in the page: the largest type that leaves the photo its room. Few words, large type; many words, more of the page.
 * A programme too long even for the smallest type is spread over two columns rather than cut.
 */
export const FIT_PAGE = `(() => {
  const page = document.querySelector('.page'), q = (s) => page.querySelector(s), t = q('.t'), h1 = q('h1'), days = q('.days');
  const set = (k, v) => page.style.setProperty(k, String(v));
  const wide = () => [...page.querySelectorAll('h1,.fares,.price,.tel,.cells')].some((e) => e.scrollWidth > e.clientWidth + 1);
  const top = () => ${PAGE_HEIGHT - FOOT} - t.offsetHeight;
  // 1 = few words, 0 = many, below 0 = the heaviest pages
  const size = (k) => {
    const v = (base, up, down) => base + (k < 0 ? down : up) * k;
    set('--b', v(38, 8, 2)); set('--p', v(128, 26, 30)); set('--g', v(26, 18, 10)); set('--l', v(1.26, .12, .07)); set('--q', v(.3, 0, .14));
    const room = v(238, 110, 50);
    for (let s = Math.round(v(92, 32, 18)); s >= 48; s -= 2) { set('--h', s); if (h1.offsetHeight <= room && h1.scrollWidth <= h1.clientWidth) break; }
  };
  const fit = () => {
    for (let k = 1; k > .01; k -= .05) { size(k); if (top() >= 720 && !wide()) return true; }
    for (let k = 0; k > -1.01; k -= .1) { size(k); if (top() >= ${HIGHEST_TOP} && !wide()) return true; }
    return false;
  };
  if (!fit() && days && days.children.length > 7) { days.style.cssText = 'display:block;columns:2;column-gap:40px'; for (const li of days.children) li.style.cssText = 'display:grid;grid-template-columns:1.9em 1fr;break-inside:avoid'; fit(); }
  const box = page.getBoundingClientRect(), words = [], walk = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
  let spill = top() < ${HIGHEST_TOP} - 100 ? 'height ' + top() : wide() ? 'width' : '';
  for (let n; (n = walk.nextNode());) { if (!n.textContent.trim()) continue; const r = document.createRange(); r.selectNodeContents(n);
    for (const b of r.getClientRects()) { if (!b.width || !b.height) continue; words.push({ x: b.left - box.left, y: b.top - box.top, w: b.width, h: b.height }); if (b.right > box.right - 20) spill = spill || 'text ' + n.textContent.trim().slice(0, 30); } }
  const foot = document.createElement('span'); foot.style.cssText = 'display:inline-block;width:0;height:0'; q('.len').append(foot);
  const baseline = foot.getBoundingClientRect().bottom - box.top; foot.remove();
  return { top: top(), baseline, words, spill };
})()`;
