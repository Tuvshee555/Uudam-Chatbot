/**
 * A trip's number in a list, stamped on its cover picture when Meta fetches it (listCovers.ts): a large gold circle
 * with the dark number, top left, still readable after Messenger shrinks the picture to a phone's width. Sharp only
 * (its own text engine and the font the cards use), never the browser, so it takes a fraction of a second.
 */
import path from "node:path";
import sharp from "sharp";
import { getBrand } from "../brand";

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

/**
 * A stand-in cover from the trip's own website photo, for a trip whose drawn cover is not ready: the photo at 4:5 with
 * the trip's name on a band in the brand's colour. No price and no date, so it can never be out of date. Without a
 * photo (none, or the photo host is down) the name stands on the plain colour: one missing picture would make Meta
 * refuse the whole list's pictures.
 */
export async function photoCover(photo: Buffer | null, title: string): Promise<Buffer> {
  const { navy } = badgeColours();
  const height = Math.round(WIDTH * 1.25);
  const plain = () => sharp({ create: { width: WIDTH, height, channels: 3, background: navy } }).png().toBuffer();
  const base = photo
    ? await sharp(photo).rotate().resize(WIDTH, height, { fit: "cover", position: "attention" }).toBuffer().catch(plain)
    : await plain();
  const name = title.trim();
  if (!name) return sharp(base).jpeg({ quality: 90 }).toBuffer();
  const text = await sharp({
    text: {
      text: `<span foreground="#ffffff">${escapeMarkup(name)}</span>`,
      font: "Noto Sans Bold",
      fontfile: path.join(/*turbopackIgnore: true*/ process.cwd(), "public/fonts/NotoSans-Bold.ttf"),
      width: WIDTH - 120,
      height: 190,
      align: "centre",
      wrap: "word",
      rgba: true,
    },
  }).png().toBuffer();
  const size = await sharp(text).metadata();
  const band = (size.height ?? 0) + 90;
  const strip = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${band}"><rect width="100%" height="100%" fill="${navy}" fill-opacity="0.9"/></svg>`);
  return sharp(base).composite([
    { input: strip, left: 0, top: height - band },
    { input: text, left: Math.round((WIDTH - (size.width ?? 0)) / 2), top: height - band + 45 },
  ]).jpeg({ quality: 90 }).toBuffer();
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
