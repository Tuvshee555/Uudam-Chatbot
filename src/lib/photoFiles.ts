/**
 * Passport photos as separate files. A page can put only one picture on the clipboard, so it downloads the photos, and the
 * small Windows helper (public/zurag-huulagch.cmd) gathers them into a folder and copies the files, as Ctrl+C in a folder does.
 */
export type Photo = { url: string; name: string };

/** The same person once: a passport sent twice is one photo. A photo nobody could read is kept. */
export function onePerPassport<T>(items: T[], numberOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => { const number = numberOf(item).replace(/\s+/g, "").toUpperCase(); if (!number) return true; if (seen.has(number)) return false; seen.add(number); return true; });
}

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic", "application/pdf": "pdf" };

/** «Passport 2of4 k3f9a1 BAT DORJ.jpg»: the helper reads which photos belong together, and how many to wait for, from the name. */
export function photoFileName(index: number, total: number, batch: string, name: string, type: string): string {
  const person = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[. ]+$/, "");
  return `Passport ${index + 1}of${total} ${batch} ${person || "Паспорт"}.${EXTENSIONS[type.split(";")[0].trim().toLowerCase()] ?? "jpg"}`;
}

/** Downloads every photo as a file of its own. Answers with those that could not be opened. */
export async function savePhotos(photos: Photo[]): Promise<Photo[]> {
  const read = await Promise.all(photos.map(async (photo) => {
    try {
      const response = await fetch(photo.url);
      return response.ok ? { photo, blob: await response.blob() } : { photo, blob: null };
    } catch { return { photo, blob: null }; }
  }));
  const batch = Date.now().toString(36);
  const ready = read.flatMap(({ photo, blob }) => (blob ? [{ photo, blob }] : []));
  for (const [index, { photo, blob }] of ready.entries()) {
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement("a"), { href: url, download: photoFileName(index, ready.length, batch, photo.name, blob.type) }).click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    // Downloads started in one breath are dropped by the browser.
    await new Promise((resolve) => window.setTimeout(resolve, 200));
  }
  return read.filter(({ blob }) => !blob).map(({ photo }) => photo);
}
