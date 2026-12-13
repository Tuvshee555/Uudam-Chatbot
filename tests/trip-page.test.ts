/**
 * The picture itself (src/lib/tripCards html, photo, listNumber). Owner, 2026-12-13: the photo fills the whole page and the
 * words lie straight on it, "not specifically in some white box". Names, prices and dates are invented.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import sharp from "sharp";
import { applyTestEnv } from "./helpers/env";
import type { PageFare, TripCardContent } from "../src/lib/tripCards/content";

applyTestEnv();

const price = (amount: string, from = false) => ({ amount, from });
const fare = (day: string, adult: string, child: string | null, fields: Partial<PageFare> = {}): PageFare =>
  ({ label: "", months: [{ year: "", month: "3", days: [day] }], adult: price(adult), child: child ? price(child) : null, sale: "", ...fields });
const content = (fields: Partial<TripCardContent> = {}): TripCardContent => ({
  tripId: "velmor-1", title: "Вэлмор – Кардан аялал", duration: "8 өдөр 7 шөнө", fares: [fare("17", "1,100,000₮", "900,000₮")], priceLabel: "Том хүн",
  dates: [], schedule: "", childAges: "2–11 нас", infant: "", dependsOn: "", soldOut: false,
  days: [{ from: 1, to: 1, title: "Вэлмор хот" }, { from: 2, to: 4, title: "Кардан нуур" }], photos: [], phones: ["7700-0000", "7700-0001", "7700-0002"], site: "example.test", ...fields,
});
const words = async (fields: Partial<TripCardContent> = {}) => {
  const { tripPageHtml } = await import("../src/lib/tripCards/html");
  return tripPageHtml(content(fields), { font: "data:,", mark: "data:," }).replace(/^[\s\S]*<body>/u, "").replace(/<[^>]+>/gu, "|").replace(/&#(\d+);/gu, (_, code: string) => String.fromCharCode(Number(code))).replace(/\u00a0/gu, " ").replace(/[|\s]*\|[|\s]*/gu, "|");
};

test("one price is the large line; its date, the child's price, the programme and two phones follow", async () => {
  assert.equal(await words(), "|8 өдөр 7 шөнө|Вэлмор – Кардан аялал|1,100,000₮|Гарах өдөр|3 сарын|17|Хүүхэд 2–11 нас|900,000₮|Хөтөлбөр|1|Вэлмор хот|2–4|Кардан нуур|7700-0000|7700-0001|example.test|");
});

test("several prices: the lowest large with «-өөс», then a row for each; one child price for all is one line", async () => {
  const two = await words({ fares: [fare("17", "1,300,000₮", "900,000₮"), fare("24", "1,100,000₮", "800,000₮")] });
  assert.match(two, /\|1,100,000₮\|-өөс\|Гарах өдөр\|Том хүн\|Хүүхэд\|3 сарын\|17\|1,300,000₮\|900,000₮\|3 сарын\|24\|1,100,000₮\|800,000₮\|Хүүхэд 2–11 нас\|/u);
  const oneChild = await words({ fares: [fare("17", "1,300,000₮", "900,000₮"), fare("24", "1,100,000₮", "900,000₮")] });
  assert.match(oneChild, /\|Гарах өдөр\|Том хүн\|3 сарын\|17\|1,300,000₮\|3 сарын\|24\|1,100,000₮\|Хүүхэд 2–11 нас\|900,000₮\|/u);
  const sale = await words({ fares: [fare("17", "1,000,000₮", "900,000₮", { sale: "хямдрал −9%" }), fare("24", "1,100,000₮", "900,000₮")] });
  assert.match(sale, /\|17\|хямдрал −9%\|1,000,000₮\|/u);
});

test("a full trip shows no price and no date; a room's price never stands alone and large; no fare leaves the dates", async () => {
  const full = await words({ soldOut: true, fares: [], dates: [] });
  assert.match(full, /\|Суудал дүүрсэн\|Хөтөлбөр\|/u);
  assert.doesNotMatch(full, /₮|Гарах өдөр/u);
  const room = await words({ priceLabel: "Өрөөний үнэ", childAges: "", dates: [{ year: "", month: "4", days: ["2", "9"] }],
    fares: [{ label: "2 хүний өрөө", months: [], adult: price("2,400,000₮"), child: null, sale: "" }] });
  assert.match(room, /Вэлмор – Кардан аялал\|Өрөөний үнэ\|2 хүний өрөө\|2,400,000₮\|Гарах өдөр\|4 сар\|2,\|9\|/u);
  assert.match(await words({ fares: [], dates: [{ year: "", month: "4", days: ["2"] }] }), /аялал\|Гарах өдөр\|4 сарын\|2\|Хөтөлбөр/u);
  assert.match(await words({ fares: [], schedule: "Долоо хоног бүр" }), /аялал\|Долоо хоног бүр\|Хөтөлбөр/u);
});

test("what staff typed cannot become markup", async () => {
  const { tripPageHtml } = await import("../src/lib/tripCards/html");
  const html = tripPageHtml(content({ title: "<img src=x onerror=1>", schedule: "<b>", fares: [], infant: "<i>" }), { font: "data:,", mark: "data:," });
  assert.doesNotMatch(html, /<img src=x|<p class="when"><b>|Нярай <span class="nb"><i>/u);
});

const linear = (value: number) => { const v = value / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
/** A bright beach with stripes, so a covered or flat area would show. */
async function beach(width: number, height: number): Promise<Buffer> {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([(x >> 4) % 2 ? 255 : 214, (x >> 4) % 2 ? 250 : 208, (x >> 4) % 2 ? 240 : 196], (y * width + x) * 3);
  return sharp(data, { raw: { width, height, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
}

test("the photo reaches every edge, stays bright above the words, and white words read on its whitest sand", async () => {
  const { photoPage } = await import("../src/lib/tripCards/photo");
  const { PAGE_SCALE } = await import("../src/lib/tripCards/html");
  for (const [width, height] of [[1400, 933], [800, 1200], [1600, 600]]) {
    const top = 900;
    const page = await photoPage(await beach(width, height), { top, words: [{ x: 60, y: top, w: 900, h: 900 }] });
    assert.deepEqual([page.width, page.height], [1440, 2560]);
    // Places are in layout units (1080x1920); the picture itself is drawn larger.
    const light = (x: number, y: number) => { const i = (Math.round(y * PAGE_SCALE) * page.width + Math.round(x * PAGE_SCALE)) * 3; return 0.2126 * linear(page.data[i]) + 0.7152 * linear(page.data[i + 1]) + 0.0722 * linear(page.data[i + 2]); };
    const row = (y: number, from = 0, to = 1080) => Array.from({ length: to - from }, (_, x) => light(from + x, y));
    assert.ok(Math.min(...row(450)) > 0.4, `${width}x${height}: daylight above the words`);
    for (const y of [920, 1300, 1800]) assert.ok(1.05 / (Math.max(...row(y, 60, 960)) + 0.05) >= 4.5, `${width}x${height}: contrast at ${y}: ${(1.05 / (Math.max(...row(y, 60, 960)) + 0.05)).toFixed(2)}`);
    // Still the photo at the very foot and in the corners: its stripes are there, not one flat colour.
    for (const y of [2, 1000, 1600, 1917]) { const all = row(y); assert.ok(Math.max(...all) - Math.min(...all) > 0.005, `${width}x${height}: the photo is seen at ${y}`); }
  }
});

test("the number is stamped at the right of the page's own first line, and nothing else changes", async () => {
  const { numberPlace, stampListNumber } = await import("../src/lib/tripCards/listNumber");
  const plain = (note?: string) => { const page = sharp({ create: { width: 1080, height: 1920, channels: 3, background: "#336699" } }); return (note ? page.withExif({ IFD0: { ImageDescription: note } }) : page).jpeg({ quality: 95 }).toBuffer(); };
  const inked = async (jpeg: Buffer) => {
    const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    let [left, right, top, bottom] = [info.width, 0, info.height, 0];
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * 3] > 200) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
    return { left, right, top, bottom };
  };
  for (const baseline of [520, 1010]) for (const number of [1, 7, 10]) {
    const ink = await inked(await stampListNumber(await plain(numberPlace(baseline).note), number));
    assert.ok(Math.abs(ink.bottom - baseline) <= 4, `${number} stands on ${baseline}: ${ink.bottom}`);
    assert.ok(ink.right <= 1024 && ink.right > 990 && ink.left > 860 && ink.bottom - ink.top < 100, JSON.stringify(ink));
  }
  // A page without the note still gets its number, inside Messenger's middle square.
  const unknown = await inked(await stampListNumber(await plain(), 3));
  assert.ok(unknown.top > 420 && unknown.bottom < 1500);
  await assert.rejects(() => stampListNumber(Buffer.alloc(0), 0));
});

test("the page's font holds every letter and sign the pages print", async () => {
  const { localBrowserPath } = await import("../src/lib/catalogue/render/browser");
  const { FIT_PAGE, tripPageHtml } = await import("../src/lib/tripCards/html");
  if (!localBrowserPath()) return;
  const { preparePage, withRenderPage } = await import("../src/lib/catalogue/render/browser");
  const font = `data:font/ttf;base64,${readFileSync("public/fonts/Manrope.ttf").toString("base64")}`;
  const days = Array.from({ length: 12 }, (_, i) => ({ from: i + 1, to: i + 1, title: i % 2 ? "Вэлмор – Кардан хот" : "Чөлөөт өдөр" }));
  const heavy = content({ title: "Вэлмор – Кардан – Дорсо – Лэмир хотуудын шинэ жилийн аялал", childAges: "2–11 нас, оргүй", infant: "100,000₮", dependsOn: "Үнэ буудлаас хамаарна", days,
    fares: ["2", "5", "9", "12", "16", "19", "23"].map((day, i) => fare(day, `1,${i + 1}00,000₮`, `9${i}0,000₮`)) });
  const mark = `data:image/png;base64,${readFileSync("public/poster/magnai-mark.png").toString("base64")}`;
  await withRenderPage({ width: 1080, height: 1920, scale: 1 }, async (page) => {
    for (const [name, fields] of Object.entries({ short: content(), heavy })) {
      await preparePage(page, tripPageHtml(fields, { font, mark }));
      const logo = await page.evaluate(() => { const { x, y, width, height } = document.querySelector(".mark")!.getBoundingClientRect(); return { x, y, width, height }; });
      assert.ok(logo.x >= 40 && logo.y >= 40 && logo.height > 80 && logo.width < 260 && logo.y + logo.height < 300, `${name}: logo ${JSON.stringify(logo)}`);
      const layout = await page.evaluate(FIT_PAGE) as import("../src/lib/tripCards/html").PageLayout;
      assert.equal(layout.spill, "", name);
      assert.ok(layout.top >= 420 && layout.baseline > layout.top && layout.words.every((box) => box.y >= 420 && box.y + box.h <= 1900 && box.x >= 40 && box.x + box.w <= 1040), `${name}: ${layout.top}`);
      const covered = await page.evaluate(async (letters) => {
        const canvas = document.createElement("canvas").getContext("2d")!;
        // Two fallbacks of different widths: a letter the font lacks would measure differently.
        return [...letters].filter((letter) => { canvas.font = "40px Page, monospace"; const a = canvas.measureText(letter).width; canvas.font = "40px Page, serif"; const b = canvas.measureText(letter).width; return a !== b; }).join("");
      }, "АБВГДЕЁЖЗИЙКЛМНОӨПРСТУҮФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмноөпрстуүфхцчшщъыьэюяӨөҮү₮–‑-…−%,.0123456789");
      assert.equal(covered, "", "letters the font lacks");
    }
  });
});
