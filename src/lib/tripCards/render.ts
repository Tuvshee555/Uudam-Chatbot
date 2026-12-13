/**
 * TripCardContent -> the trip's one page, a 1440x2560 JPEG. The browser lays out the words on an empty page, the photo is
 * made for exactly those words (photo.ts), and the two are put together: the browser never holds the photo.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { getBrand } from "../brand";
import { preparePage, withRenderPage } from "../catalogue/render/browser";
import { defaultImageFetcher } from "../catalogue/render/images";
import { logWarn } from "../observability";
import type { TripCardContent } from "./content";
import { FIT_PAGE, PAGE_HEIGHT, PAGE_SCALE, PAGE_WIDTH, tripPageHtml, type PageLayout } from "./html";
import { numberPlace } from "./listNumber";
import { pageSharpness, photoPage, plainPage } from "./photo";

/** A photo with fewer of its own pixels across the page looks soft on a phone: the next one is tried. */
const SHARP_ENOUGH = 430;
const PHOTOS_TRIED = 5;

/** Staff's first photo that is large enough for a whole page; else the largest of the first few. */
async function pagePhoto(urls: string[]): Promise<Uint8Array | null> {
  let best: { bytes: Uint8Array; sharpness: number } | null = null;
  for (const url of urls.slice(0, PHOTOS_TRIED)) {
    try {
      const bytes = await defaultImageFetcher(url);
      if (!bytes) continue;
      const { width = 0, height = 0, orientation = 1 } = await sharp(bytes).metadata();
      const sharpness = orientation >= 5 ? pageSharpness(height, width) : pageSharpness(width, height);
      if (sharpness >= SHARP_ENOUGH) return bytes;
      if (!best || sharpness > best.sharpness) best = { bytes, sharpness };
    } catch { /* the next photo */ }
  }
  return best?.bytes ?? null;
}

/** `complete` is false when the trip has photos and none could be read: such a page is drawn again soon (store.ts). */
export async function renderTripPage(content: TripCardContent): Promise<{ jpeg: Buffer; complete: boolean }> {
  const file = (name: string) => readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), name));
  const [font, mark, photo] = await Promise.all([file("public/fonts/Manrope.ttf"), file(`public/poster/${getBrand().key}-mark.png`), pagePhoto(content.photos)]);
  const html = tripPageHtml(content, { font: `data:font/ttf;base64,${font.toString("base64")}`, mark: `data:image/png;base64,${mark.toString("base64")}` });
  const { layout, words } = await withRenderPage({ width: PAGE_WIDTH, height: PAGE_HEIGHT, scale: PAGE_SCALE }, async (page) => {
    await preparePage(page, html);
    const layout = await page.evaluate(FIT_PAGE) as PageLayout;
    return { layout, words: await page.screenshot({ type: "png", animations: "disabled", omitBackground: true }) };
  });
  if (layout.spill) logWarn("trip_cards.content_spill", { tripId: content.tripId, spill: layout.spill });
  const place = numberPlace(layout.baseline);
  // The number's own place is made ready for it on every page, so a page with and without a number is the same.
  const ground = photo ? await photoPage(photo, { top: layout.top, words: [...layout.words, place.box] }) : await plainPage();
  const jpeg = await sharp(ground.data, { raw: { width: ground.width, height: ground.height, channels: 3 } })
    .composite([{ input: words }])
    .withExif({ IFD0: { ImageDescription: place.note } })
    .jpeg({ quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer();
  return { jpeg, complete: Boolean(photo) || !content.photos.length };
}
