/**
 * The trip's photo as the WHOLE page, ready for white words. The page is laid out as 1080x1920 and drawn a third larger
 * each way (1440x2560; owner, 2026-12-13: "make the quality little higher"): `S` turns layout pixels into drawn ones.
 *
 * Owner, 2026-12-13: the photo fills the page and the words lie on it, with no box. So nothing dark is laid over it.
 * Behind the words the photo's own bright parts are brought down, as an hour later in the evening: a night city stays as
 * it is, white sand turns to evening sand, pale sky to deep blue. The focus gets a little softer towards the foot.
 *
 * A wide photo on a tall page is cut at the sides, never at random: the slice goes to what the photo is about, and the
 * subject stands above the words. The near ground or water below it is drawn out a little to reach the foot of the page.
 *
 * Pure pixels (sharp + plain loops): the same photo and the same words always give the same page.
 */
import sharp, { type Sharp } from "sharp";
import { PAGE_HEIGHT, PAGE_SCALE as S, PAGE_WIDTH, type Box } from "./html";

const W = PAGE_WIDTH * S, H = PAGE_HEIGHT * S;

/** How high the photo stands (drawn pixels) before its lower half is drawn out, and how far it may be drawn out. */
const PHOTO_LEAST = Math.round(1640 * S);
const STRETCH_MOST = 1.5;
/** Where the subject stands, as a part of the free height above the words. */
const SUBJECT_AT = 0.66;
/** Light left behind the words: first lines, then further down (linear light, 0..1). White stays 4.5 times brighter. */
const LIGHT_FIRST = 0.146;
const LIGHT_DEEP = 0.135;

type Raster = { data: Buffer; width: number; height: number };
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const smooth = (from: number, to: number, value: number) => { const t = clamp((value - from) / (to - from), 0, 1); return t * t * (3 - 2 * t); };
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });

const rgb = async (image: Sharp): Promise<Raster> => {
  const { data, info } = await image.toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
};
const fromRaw = (image: Raster) => sharp(image.data, { raw: { width: image.width, height: image.height, channels: 3 } });

/** How many of the photo's own pixels span the page: under about 430 it looks soft on a phone. */
export function pageSharpness(width: number, height: number): number {
  return Math.min(width, (W * height) / Math.min(H, Math.max(PHOTO_LEAST, (W * height) / width)));
}

// ---- What the photo is about -------------------------------------------------------------------------------------
const CELLS = 64;

type Sight = { rows: number; px: Buffer; stands: Float32Array; middle: number; mirrored: boolean; ratio: number };

/** A small copy of the photo, and how far each cell stands out from its own row (sky, sea and sand are even along a row). */
async function look(photo: Raster): Promise<Sight> {
  const ratio = photo.width / photo.height;
  const rows = Math.max(8, Math.round(CELLS / ratio));
  const { data: px } = await rgb(fromRaw(photo).resize(CELLS, rows, { fit: "fill" }));
  const stands = new Float32Array(CELLS * rows);
  let alike = 0, all = 0, weight = 0, height = 0;
  for (let y = 0; y < rows; y++) {
    const row = Array.from({ length: CELLS }, (_, x) => {
      const i = (y * CELLS + x) * 3, [r, g, b] = [px[i], px[i + 1], px[i + 2]];
      return [(r + g + b) / 3, (r - g) * 1.2, ((r + g) / 2 - b) * 0.8];
    });
    const mean = [0, 1, 2].map((c) => row.reduce((sum, cell) => sum + cell[c], 0) / CELLS);
    const off = row.map((cell) => cell.map((value, c) => value - mean[c]));
    off.forEach((cell, x) => {
      const out = Math.max(0, Math.hypot(...cell) - 14);
      stands[y * CELLS + x] = out;
      weight += out;
      height += out * (y + 0.5);
      cell.forEach((value, c) => { alike += value * off[CELLS - 1 - x][c]; all += value * value; });
    });
  }
  return { rows, px, stands, middle: weight ? height / weight / rows : 0.5, mirrored: alike / (all || 1) >= 0.35, ratio };
}

/** The widest slice of the photo, moved sideways to what it is about; its edges do not cut through a thing seen above the words. */
function slice(sight: Sight, tall: number, from: number, to: number): { left: number; span: number } {
  const span = Math.min(CELLS, (CELLS * W) / (tall * sight.ratio));
  let left = (CELLS - span) / 2;
  if (sight.mirrored || span >= CELLS) return { left, span };
  const column = new Float32Array(CELLS), seen = new Float32Array(CELLS);
  for (let y = 0; y < sight.rows; y++) {
    const free = (y + 0.5) / sight.rows > from && (y + 0.5) / sight.rows < to;
    for (let x = 0; x < CELLS; x++) { const value = sight.stands[y * CELLS + x]; column[x] += value * (free ? 1 : 0.3); if (free) seen[x] += value; }
  }
  const peak = Math.max(...seen) || 1;
  const cuts = (x: number) => x < 1 || x > CELLS - 1 ? 0.3
    : (seen[Math.max(0, Math.floor(x) - 1)] + 2 * seen[Math.min(CELLS - 1, Math.floor(x))] + seen[Math.min(CELLS - 1, Math.floor(x) + 1)]) / 4 / peak;
  let best = -1;
  for (let x = 0; x + span <= CELLS + 0.01; x += 0.5) {
    let value = 0;
    for (let i = 0; i < CELLS; i++) { const u = (i + 0.5 - x) / span; if (u > 0 && u < 1) value += column[i] * Math.sin(Math.PI * u) ** 0.7; }
    const off = (x + span / 2) / CELLS - 0.5;
    value *= Math.exp((-off * off) / 0.075) * (1 - 0.3 * (cuts(x) + cuts(x + span)));
    if (value > best) { best = value; left = x; }
  }
  return { left, span };
}

/** Empty sky over the slice, as a part of the photo's height. Leaves and wires hanging in from the top do not count. */
function emptySky({ px, rows }: Sight, { left, span }: { left: number; span: number }): number {
  const edge = (x: number, y: number) => {
    const i = (y * CELLS + x) * 3;
    return Math.max(0, Math.max(...[0, 1, 2].map((c) => Math.max(Math.abs(px[i + c] - px[i + 3 + c]), Math.abs(px[i + c] - px[i + CELLS * 3 + c])))) - 16);
  };
  const line = new Float32Array(rows - 1);
  for (let x = Math.ceil(left); x < Math.min(CELLS - 1, Math.floor(left + span)); x++) {
    if ([0, 1, 2].some((y) => edge(x, y) > 12)) continue;
    for (let y = 0; y < rows - 1; y++) line[y] += edge(x, y);
  }
  const all = line.reduce((sum, value) => sum + value, 0);
  for (let y = 0, sum = 0; y < line.length; y++) { sum += line[y]; if (sum >= all * 0.006) return all ? y / rows : 0; }
  return 0;
}

// ---- The photo on the page ---------------------------------------------------------------------------------------

/** The photo over the whole page: its slice, less the empty sky, the lower half drawn out to the foot. */
async function cover(photo: Raster, sight: Sight, top: number): Promise<{ page: Raster; zoom: number }> {
  let tall = Math.min(H, Math.max(PHOTO_LEAST, W / sight.ratio));
  let cut = slice(sight, tall, 0, 1), sky = 0;
  for (; ; tall += 25 * S) {
    sky = 0;
    for (let pass = 0; pass < 2; pass++) {
      cut = slice(sight, tall, sky / tall, (sky + top) / tall);
      sky = Math.round(clamp(Math.min(sight.middle * tall - SUBJECT_AT * top, emptySky(sight, cut) * tall - 110 * S, 0.24 * tall), 0, tall));
    }
    if ((2 * H) / (tall - sky) - 1 <= STRETCH_MOST || tall >= H) break;
  }
  sky = clamp(sky, 0, Math.max(0, Math.round(tall - (2 * H) / (STRETCH_MOST + 1))));
  const scale = tall / photo.height;
  const width = Math.min(photo.width, Math.round(W / scale)), above = Math.min(photo.height - 2, Math.round(sky / scale));
  const left = clamp(Math.round((cut.left / CELLS) * photo.width), 0, photo.width - width);
  const height = clamp(Math.round(tall) - sky, 2, H);
  const shown = await rgb(fromRaw(photo).extract({ left, top: above, width, height: photo.height - above }).resize(W, height, { fit: "fill", kernel: "lanczos3" }));
  if (height === H) return { page: shown, zoom: scale };
  const page = Buffer.allocUnsafe(W * H * 3), half = height / 2, more = H - height;
  for (let y = 0, at = 0; y < H; y++) {
    while (at < height - 1 && (at <= half ? at : at + more * ((at - half) / (height - half)) ** 1.75) < y) at += 0.05;
    const a = Math.min(height - 1, Math.floor(at)) * W * 3, b = Math.min(height - 1, Math.floor(at) + 1) * W * 3, part = at - Math.floor(at);
    for (let i = 0; i < W * 3; i++) page[y * W * 3 + i] = shown.data[a + i] + (shown.data[b + i] - shown.data[a + i]) * part;
  }
  return { page: { data: page, width: W, height: H }, zoom: scale };
}

/** Where the words stand, spread out softly (0..1 per 20 px cell of the layout): between and beside them the photo keeps more light. */
function nearWords(words: Box[]): (x: number, y: number) => number {
  const cols = PAGE_WIDTH / 20, rows = PAGE_HEIGHT / 20;
  let map = new Float32Array(cols * rows);
  for (const box of words) {
    for (let y = Math.max(0, Math.floor((box.y - 10) / 20)); y < Math.min(rows, (box.y + box.h + 10) / 20); y++) {
      for (let x = Math.max(0, Math.floor((box.x - 60) / 20)); x < Math.min(cols, (box.x + box.w + 60) / 20); x++) map[y * cols + x] = 1;
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const next = new Float32Array(cols * rows);
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        let sum = 0;
        for (let d = -4; d <= 4; d++) sum += map[clamp(y + d * dy, 0, rows - 1) * cols + clamp(x + d * dx, 0, cols - 1)];
        next[y * cols + x] = sum / 9;
      }
      map = next;
    }
  }
  return (x, y) => {
    const u = clamp(x / 20 - 0.5, 0, cols - 1.001), v = clamp(y / 20 - 0.5, 0, rows - 1.001), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, at = j * cols + i;
    return (map[at] * (1 - a) + map[at + 1] * a) * (1 - b) + (map[at + cols] * (1 - a) + map[at + cols + 1] * a) * b;
  };
}

/** The colour of the photo's own sky against its brightness: white clouds and sand turn to its evening, not to grey. */
function eveningColour({ px, rows }: Sight): number[] {
  const sum = [0, 0, 0];
  for (let i = 0; i < Math.floor(rows * 0.4) * CELLS * 3; i += 3) {
    const high = Math.max(px[i], px[i + 1], px[i + 2]), weight = (high - Math.min(px[i], px[i + 1], px[i + 2])) / (high + 1) + 0.01;
    for (let c = 0; c < 3; c++) sum[c] += px[i + c] * weight;
  }
  const mean = luma(sum[0], sum[1], sum[2]) || 1;
  return sum.map((value) => Math.max(0.1, 1 + (value / mean - 1) * 1.45));
}

async function soften(page: Raster, sigma: number): Promise<Buffer> {
  return (await rgb(fromRaw(page).blur(sigma))).data;
}

/** Evening behind the words, the daylight left above them; the top edge a little deeper, for the logo. */
async function evening(page: Raster, sight: Sight, zoom: number, layout: { top: number; words: Box[] }): Promise<Raster> {
  const { top } = layout, px = page.data;
  const [soft, softer] = await Promise.all([soften(page, 2 * S), soften(page, 6 * S)]);
  const near = nearWords(layout.words), tint = eveningColour(sight);
  // A photo shown larger than it is gets a touch of sharpness back, where no words stand.
  const crisp = clamp((zoom - 1) * 0.6, 0, 0.6);
  const px3 = [0, 0, 0];
  for (let y = 0; y < H; y++) {
    const line = y / S;
    const words = smooth(top - 290, top + 10, line), head = 0.4 * (1 - smooth(20, 340, line));
    const blur = smooth(top - 120, top + 80, line), more = smooth(top + 120, top + 620, line), deep = smooth(top + 80, top + 480, line);
    const light = LIGHT_FIRST + (LIGHT_DEEP - LIGHT_FIRST) * deep, curve = 0.55 + 0.13 * deep;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      for (let c = 0; c < 3; c++) {
        let value = px[i + c];
        value += (value - soft[i + c]) * crisp * (1 - blur);
        value += (soft[i + c] - value) * blur;
        px3[c] = clamp(value + (softer[i + c] - value) * blur * more, 0, 255);
      }
      let [r, g, b] = px3;
      { // a little more colour where there is little
        const l = luma(r, g, b), high = Math.max(r, g, b), k = 1 + 0.16 * (1 - (high ? (high - Math.min(r, g, b)) / high : 0));
        r = clamp(l + (r - l) * k, 0, 255); g = clamp(l + (g - l) * k, 0, 255); b = clamp(l + (b - l) * k, 0, 255);
      }
      const amount = Math.max(head, words && words * (0.66 + 0.34 * Math.min(1, near(x / S, line) * 1.5)));
      if (amount > 0.002) {
        const bright = luma(LINEAR[r | 0], LINEAR[g | 0], LINEAR[b | 0]) + 0.0005;
        const wanted = head > words ? light * (1 - Math.exp(-bright / light)) : light * bright ** curve;
        const k = 1 + (Math.min(1, (wanted / bright) ** 0.4545) - 1) * amount;
        r *= k; g *= k; b *= k;
        const l = luma(r, g, b), high = Math.max(r, g, b), colour = high ? (high - Math.min(r, g, b)) / high : 0, warm = high ? clamp(((r - b) / high) * 4, 0, 1) : 0;
        const lean = amount * 0.5 * (1 - colour) ** 2 * (1 - warm), rich = 1 + (0.2 + 0.35 * warm) * amount;
        r = l + (r - l) * rich; g = l + (g - l) * rich; b = l + (b - l) * rich;
        r += (l * tint[0] - r) * lean; g += (l * tint[1] - g) * lean; b += (l * tint[2] - b) * lean;
        // Fine grain (the same on every run), or a smooth sky would show steps.
        let noise = Math.imul(y * W + x + 1, 2654435761); noise = Math.imul(noise ^ (noise >>> 15), 2246822519);
        const grain = (((noise ^ (noise >>> 13)) >>> 0) / 2147483648 - 1) * amount;
        r += grain; g += grain; b += grain;
      }
      px[i] = clamp(r + 0.5, 0, 255); px[i + 1] = clamp(g + 0.5, 0, 255); px[i + 2] = clamp(b + 0.5, 0, 255);
    }
  }
  return page;
}

export async function photoPage(bytes: Uint8Array, layout: { top: number; words: Box[] }): Promise<Raster> {
  const photo = await rgb(sharp(bytes).rotate().resize(4000, 4000, { fit: "inside", withoutEnlargement: true }));
  const sight = await look(photo);
  const { page, zoom } = await cover(photo, sight, layout.top * S);
  return evening(page, sight, zoom, layout);
}

/** No photo at all: a quiet evening sky, so the words still stand on something. */
export async function plainPage(): Promise<Raster> {
  return rgb(sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#3f7ba6"/><stop offset=".5" stop-color="#27587c"/><stop offset="1" stop-color="#15374f"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`)));
}
