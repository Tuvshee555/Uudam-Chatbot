/**
 * Several photos as one picture. A browser puts one picture at a time on the clipboard, so the passports of a family are
 * laid out on a white sheet: pasted into a chat or a document, all of them are there. Nothing leaves the browser.
 */
export type Photo = { url: string; name: string };
type Size = { width: number; height: number };
export type Placed = { x: number; y: number; width: number; height: number };

/** More on one sheet and a chat app makes the small print unreadable when it shrinks the picture. */
export const SHEET_PHOTOS = 6;
const COLUMN = 1100;
const GAP = 24;

export const sheetsOf = <T,>(photos: T[]): T[][] => Array.from({ length: Math.ceil(photos.length / SHEET_PHOTOS) }, (_, index) => photos.slice(index * SHEET_PHOTOS, (index + 1) * SHEET_PHOTOS));

/** Two columns, each photo whole and in its own shape, the next one always where there is room first. */
export function layoutSheet(sizes: Size[]): { width: number; height: number; places: Placed[] } {
  const columns = Math.min(2, sizes.length);
  // Small photos are not blown up, only brought to one width.
  const wide = Math.min(COLUMN, Math.max(1, ...sizes.map((size) => size.width)));
  const bottom = Array.from({ length: columns }, () => GAP);
  const places = sizes.map((size) => {
    const column = bottom.indexOf(Math.min(...bottom)), height = Math.round((size.height / size.width) * wide);
    const place = { x: GAP + column * (wide + GAP), y: bottom[column], width: wide, height };
    bottom[column] += height + GAP;
    return place;
  });
  return { width: GAP + columns * (wide + GAP), height: Math.max(GAP, ...bottom), places };
}

/** The same person once: a passport sent twice is one photo. A photo nobody could read is kept. */
export function onePerPassport<T>(items: T[], numberOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => { const number = numberOf(item).replace(/\s+/g, "").toUpperCase(); if (!number) return true; if (seen.has(number)) return false; seen.add(number); return true; });
}

async function read(photo: Photo): Promise<Blob> {
  const response = await fetch(photo.url);
  if (!response.ok) throw new Error(`photo ${response.status}`);
  return response.blob();
}

async function sheet(photos: Photo[], onMissing: (photo: Photo) => void): Promise<Blob> {
  const opened = await Promise.all(photos.map((photo) => read(photo).then((blob) => createImageBitmap(blob)).catch(() => { onMissing(photo); return null; })));
  const images = opened.filter((image) => image !== null);
  if (!images.length) throw new Error("no photo");
  const { width, height, places } = layoutSheet(images);
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const paper = canvas.getContext("2d")!;
  paper.fillStyle = "#fff";
  paper.fillRect(0, 0, width, height);
  paper.imageSmoothingQuality = "high";
  images.forEach((image, index) => { const place = places[index]; paper.drawImage(image, place.x, place.y, place.width, place.height); image.close(); });
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no picture"))), "image/png"));
}

/** Puts the photos on the clipboard as one picture. Answers with those that could not be opened, or null when nothing was copied. */
export async function copyPhotos(photos: Photo[]): Promise<Photo[] | null> {
  const missing: Photo[] = [];
  try {
    // Asked for at once, while the press still counts: the picture itself comes a second later.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": sheet(photos, (photo) => missing.push(photo)) })]);
    return missing;
  } catch {
    return null;
  }
}

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/webp": "webp", "image/heic": "heic", "application/pdf": "pdf" };
/** Every photo as a file of its own, named after the person. Answers with those that could not be opened. */
export async function savePhotos(photos: Photo[]): Promise<Photo[]> {
  const missing: Photo[] = [];
  for (const [index, photo] of photos.entries()) {
    try {
      const blob = await read(photo), url = URL.createObjectURL(blob);
      const name = `${index + 1}. ${photo.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Паспорт"}.${EXTENSIONS[blob.type] ?? "jpg"}`;
      Object.assign(document.createElement("a"), { href: url, download: name }).click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      // Downloads started in one breath are dropped by the browser.
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    } catch {
      missing.push(photo);
    }
  }
  return missing;
}
