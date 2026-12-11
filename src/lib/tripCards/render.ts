/**
 * TripCardContent -> JPEGs of 1620x2025, sharp when opened full screen or saved. Encoded without chroma subsampling,
 * which is what smears coloured text.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { getBrand } from "../brand";
import { preparePage, withRenderPage } from "../catalogue/render/browser";
import { defaultImageFetcher } from "../catalogue/render/images";
import { logWarn } from "../observability";
import type { TripCardContent } from "./content";
import { CARD_HEIGHT, CARD_WIDTH, PAGINATE, tripCardsHtml } from "./html";

const SCALE = 1.5;

async function photoData(url: string, width: number, height: number): Promise<[string, string] | null> {
  try {
    const bytes = await defaultImageFetcher(url);
    if (!bytes) return null;
    const jpeg = await sharp(bytes).rotate().resize(width, height, { fit: "cover", position: "attention" }).jpeg({ quality: 88 }).toBuffer();
    return [url, `data:image/jpeg;base64,${jpeg.toString("base64")}`];
  } catch {
    return null;
  }
}

/** `complete` is false when a photo of the trip could not be fetched: such pictures are drawn again soon (store.ts). */
export async function renderTripCards(content: TripCardContent, now = new Date()): Promise<{ images: Buffer[]; complete: boolean }> {
  const brand = getBrand();
  const file = (name: string) => readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), name));
  const dayPhotos = [...new Set(content.days.flatMap((day) => day.photo && day.photo !== content.hero ? [day.photo] : []))];
  const [regular, bold, logo, ...photos] = await Promise.all([
    file("public/fonts/NotoSans-Regular.ttf"), file("public/fonts/NotoSans-Bold.ttf"), file(brand.posterLogoPath),
    content.hero ? photoData(content.hero, 1620, 1200) : null,
    ...dayPhotos.map((url) => photoData(url, 1476, 630)),
    ...content.gallery.map((url) => photoData(url, 1560, 1300)),
  ]);
  const asOf = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ulaanbaatar" }).format(now).replace(/-/g, ".");
  const html = tripCardsHtml(content, {
    regular: `data:font/ttf;base64,${regular.toString("base64")}`,
    bold: `data:font/ttf;base64,${bold.toString("base64")}`,
    logo: `data:${brand.posterLogoMime};base64,${logo.toString("base64")}`,
    photos: Object.fromEntries(photos.filter((entry): entry is [string, string] => Boolean(entry))),
    brandCss: brand.posterCss,
    asOf,
  });
  const complete = [content.hero, ...dayPhotos, ...content.gallery].filter(Boolean).length === photos.filter(Boolean).length;
  return withRenderPage({ width: CARD_WIDTH, height: CARD_HEIGHT, scale: SCALE }, async (page) => {
    await preparePage(page, html);
    const audit = await page.evaluate(PAGINATE) as { cards: number; spill: number };
    if (audit.spill) logWarn("trip_cards.content_spill", { tripId: content.tripId, ...audit });
    const images: Buffer[] = [];
    for (let i = 0; i < audit.cards; i++) {
      const png = await page.locator(".card").nth(i).screenshot({ type: "png", animations: "disabled" });
      images.push(await sharp(png).jpeg({ quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer());
    }
    return { images, complete };
  });
}
