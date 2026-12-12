/**
 * A trip's number in a list, stamped on its cover picture when Meta fetches it (listCovers.ts): a large gold circle
 * with the dark number, top left, still readable after Messenger shrinks the picture to a phone's width. Sharp only
 * (its own text engine and the font the cards use), never the browser, so it takes a fraction of a second.
 */
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { getBrand } from "../brand";
import type { TripCardContent } from "./content";

const WIDTH = 1080;
const DEFAULT_GOLD = "#f2b632";
const DEFAULT_NAVY = "#0d2b4e";

/** The brand's own colours (brand.ts posterCss), else the cards' defaults. */
export function badgeColours(css = getBrand().posterCss): { gold: string; navy: string } {
  const pick = (name: string, fallback: string) => new RegExp(`--${name}\\s*:\\s*(#[0-9a-f]{3,8})\\b`, "i").exec(css || "")?.[1] ?? fallback;
  return { gold: pick("gold", DEFAULT_GOLD), navy: pick("navy", DEFAULT_NAVY) };
}

// The text engine's first start reads the font setup (seconds): each number is drawn once per server.
const digitCache = new Map<string, Promise<Buffer>>();

function digits(number: number, colour: string, diameter: number): Promise<Buffer> {
  const key = `${number}:${colour}:${diameter}`;
  let png = digitCache.get(key);
  if (!png) {
    png = sharp({
      text: {
        text: `<span foreground="${colour}">${number}</span>`,
        font: "Noto Sans Bold",
        fontfile: path.join(/*turbopackIgnore: true*/ process.cwd(), "public/fonts/NotoSans-Bold.ttf"),
        width: Math.round(diameter * (number >= 10 ? 0.66 : 0.5)),
        height: Math.round(diameter * 0.56),
        rgba: true,
      },
    }).png().toBuffer();
    png.catch(() => digitCache.delete(key));
    digitCache.set(key, png);
  }
  return png;
}

const escapeMarkup = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The facts a trip's cover shows (content.ts): the same ones on the drawn cover and on the stand-in. */
export type CoverFacts = Pick<TripCardContent, "title" | "duration" | "headline" | "dates" | "phones" | "site">;

const HEIGHT = Math.round(WIDTH * 1.25);
const SIDE = 48;
type Piece = { input: Buffer; width: number; height: number };

async function textPiece(value: string, px: number, colour: string, options: { bold?: boolean; width?: number } = {}): Promise<Piece> {
  const bold = options.bold ?? true;
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${colour}">${escapeMarkup(value)}</span>`,
      font: `Noto Sans ${bold ? "Bold " : ""}${px}px`,
      fontfile: path.join(/*turbopackIgnore: true*/ process.cwd(), `public/fonts/NotoSans-${bold ? "Bold" : "Regular"}.ttf`),
      width: options.width ?? WIDTH - 2 * SIDE,
      wrap: "word-char",
      rgba: true,
    },
  }).png().toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

/** The largest size from `px` down at which the text is no taller than `maxHeight` (and no wider than the card). */
async function fittedText(value: string, px: number, min: number, maxHeight: number, colour: string): Promise<Piece> {
  for (let size = px; ; size -= 6) {
    const piece = await textPiece(value, size, colour);
    if (piece.height <= maxHeight && piece.width <= WIDTH - 2 * SIDE || size - 6 < min) return piece;
  }
}

/**
 * The stand-in for a trip whose drawn cover is not ready: the same card (html.ts) — photo, name, length, price, dates,
 * phone — made here without the browser, from the trip as it is when Meta fetches it. The first version was the photo
 * and the name alone; the owner saw seven of them on 2026-12-12 and they told a customer nothing. Without a readable
 * photo its place is the brand's colour: one missing picture would make Meta refuse the whole list's pictures.
 */
export async function standInCover(photo: Buffer | null, facts: CoverFacts, logo: Buffer | null = null): Promise<Buffer> {
  const { gold, navy } = badgeColours();
  const layers: OverlayOptions[] = [];
  // Bottom up: the white foot, then the facts above it; the photo fills what is left.
  const footHeight = 142;
  const footTop = HEIGHT - footHeight;
  layers.push({ left: 0, top: footTop, input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${footHeight}">`
    + `<rect width="100%" height="100%" fill="#ffffff"/><rect width="100%" height="6" fill="${gold}"/></svg>`) });
  let footLeft = SIDE;
  const mark = logo ? await sharp(logo).resize({ width: 220, height: 104, fit: "inside" }).png().toBuffer({ resolveWithObject: true }).catch(() => null) : null;
  if (mark) {
    layers.push({ input: mark.data, left: SIDE, top: footTop + 6 + Math.round((footHeight - 6 - mark.info.height) / 2) });
    footLeft += mark.info.width + 28;
  }
  const footWidth = WIDTH - SIDE - footLeft;
  const phones = facts.phones.slice(0, 2).join(" · ");
  const footLines = await Promise.all([
    ...(phones ? [textPiece(`Утас: ${phones}`, 46, navy, { width: footWidth })] : []),
    ...(facts.site ? [textPiece(facts.site, 38, navy, { bold: false, width: footWidth })] : []),
  ]);
  let footY = footTop + 6 + Math.round((footHeight - 6 - footLines.reduce((sum, line) => sum + line.height, 0) - 14 * Math.max(footLines.length - 1, 0)) / 2);
  for (const line of footLines) { layers.push({ input: line.input, left: footLeft, top: footY }); footY += line.height + 14; }

  const [title, duration, priceLabel, price, datesLabel, dates] = await Promise.all([
    facts.title.trim() ? fittedText(facts.title.trim(), 78, 48, 330, "#ffffff") : null,
    facts.duration ? fittedText(facts.duration, 48, 30, 70, navy) : null,
    facts.headline ? textPiece(facts.headline.label, 42, "#ffffff", { bold: false }) : null,
    facts.headline ? fittedText(facts.headline.price, 108, 60, 130, gold) : null,
    facts.dates ? textPiece("Гарах өдөр", 42, "#ffffff", { bold: false }) : null,
    facts.dates ? fittedText(facts.dates, 54, 36, 150, "#ffffff") : null,
  ]);
  const rows: Array<{ piece: Piece; gap: number; pill?: boolean }> = [];
  if (title) rows.push({ piece: title, gap: 0 });
  if (duration) rows.push({ piece: duration, gap: 30, pill: true });
  if (priceLabel && price) rows.push({ piece: priceLabel, gap: 28 }, { piece: price, gap: 16 });
  if (datesLabel && dates) rows.push({ piece: datesLabel, gap: 28 }, { piece: dates, gap: 16 });
  const PILL_Y = 18, PILL_X = 30;
  const heightOf = (row: { piece: Piece; pill?: boolean }) => row.piece.height + (row.pill ? 2 * PILL_Y : 0);
  const bodyHeight = rows.reduce((sum, row) => sum + row.gap + heightOf(row), 0) + 40 + 36;
  const photoHeight = footTop - bodyHeight;
  let y = photoHeight + 40;
  for (const row of rows) {
    y += row.gap;
    if (row.pill) {
      const width = row.piece.width + 2 * PILL_X, height = heightOf(row);
      layers.push({ left: SIDE, top: y, input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" rx="${height / 2}" fill="#ffffff"/></svg>`) });
      layers.push({ input: row.piece.input, left: SIDE + PILL_X, top: y + PILL_Y });
    } else layers.push({ input: row.piece.input, left: SIDE, top: y });
    y += heightOf(row);
  }
  const hero = photo ? await sharp(photo).rotate().resize(WIDTH, photoHeight, { fit: "cover", position: "attention" }).toBuffer().catch(() => null) : null;
  if (hero) layers.unshift({ input: hero, left: 0, top: 0 });
  return sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: navy } }).composite(layers)
    .jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer();
}

/** The cover (any size, 4:5) at 1080 wide with `number` in a gold circle at its top left. */
export async function stampListNumber(coverJpeg: Buffer, number: number): Promise<Buffer> {
  if (!Number.isInteger(number) || number < 1 || number > 99) throw new Error("bad_list_number");
  const { gold, navy } = badgeColours();
  const cover = await sharp(coverJpeg).resize({ width: WIDTH, fit: "inside", withoutEnlargement: false }).toBuffer();
  const d = Math.round(WIDTH * 0.2);
  const ring = Math.round(d * 0.045);
  const margin = Math.round(WIDTH * 0.035);
  const circle = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${d}" height="${d}">`
    + `<circle cx="${d / 2}" cy="${d / 2}" r="${d / 2 - ring / 2}" fill="${gold}" stroke="#ffffff" stroke-width="${ring}"/></svg>`);
  const text = await digits(number, navy, d);
  const size = await sharp(text).metadata();
  return sharp(cover).composite([
    { input: circle, left: margin, top: margin },
    { input: text, left: Math.round(margin + d / 2 - (size.width ?? 0) / 2), top: Math.round(margin + d / 2 - (size.height ?? 0) / 2) },
  ]).jpeg({ quality: 88, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer();
}
