/**
 * Passport photos copied as separate files. A page can put only one picture on the clipboard, so it hands the photos to a small
 * Windows helper on the same computer (public/zurag-huulagch.cmd), which copies the files as Ctrl+C in a folder does.
 */
export type Photo = { url: string; name: string };
type Read = { photo: Photo; blob: Blob };

export const HELPER_URL = "http://localhost:47631";

/** The same person once: a passport sent twice is one photo. A photo nobody could read is kept. */
export function onePerPassport<T>(items: T[], numberOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => { const number = numberOf(item).replace(/\s+/g, "").toUpperCase(); if (!number) return true; if (seen.has(number)) return false; seen.add(number); return true; });
}

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic", "application/pdf": "pdf" };

/** «2. BAT DORJ.jpg»: numbered, so that nobody is lost when two have one name. */
export function photoFileName(index: number, name: string, type: string): string {
  const person = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[. ]+$/, "");
  return `${index + 1}. ${person || "Паспорт"}.${EXTENSIONS[type.split(";")[0].trim().toLowerCase()] ?? "jpg"}`;
}

/** Chrome asks once whether the site may reach a program on this computer; the address space is what makes it ask instead of refusing. */
const ask = (path: string, init: RequestInit = {}) => fetch(HELPER_URL + path, { ...init, cache: "no-store", targetAddressSpace: "loopback" } as RequestInit);

/** «blocked»: Chrome was told not to let this site reach the helper. */
export async function helperState(): Promise<"here" | "absent" | "blocked"> {
  try { return (await ask("/hello")).ok ? "here" : "absent"; } catch { /* looked at below */ }
  try {
    const permission = await navigator.permissions.query({ name: "loopback-network" as PermissionName });
    return permission.state === "denied" ? "blocked" : "absent";
  } catch { return "absent"; }
}

async function readPhotos(photos: Photo[]): Promise<{ ready: Read[]; missing: Photo[] }> {
  const read = await Promise.all(photos.map(async (photo) => {
    try { const response = await fetch(photo.url); return { photo, blob: response.ok ? await response.blob() : null }; } catch { return { photo, blob: null }; }
  }));
  return { ready: read.flatMap(({ photo, blob }) => (blob ? [{ photo, blob }] : [])), missing: read.filter(({ blob }) => !blob).map(({ photo }) => photo) };
}

/** Puts the photos on the clipboard as files. Answers with those that could not be opened; throws when the helper did not copy them all. */
export async function copyPhotos(photos: Photo[]): Promise<Photo[]> {
  const { ready, missing } = await readPhotos(photos);
  if (!ready.length) return missing;
  const batch = Date.now().toString(36);
  for (const [index, { photo, blob }] of ready.entries()) {
    const sent = await ask(`/photo?batch=${batch}&name=${encodeURIComponent(photoFileName(index, photo.name, blob.type))}`, { method: "POST", headers: { "content-type": "text/plain" }, body: await blob.arrayBuffer() });
    if (!sent.ok) throw new Error(`helper ${sent.status}`);
  }
  const copied = await ask(`/copy?batch=${batch}&total=${ready.length}`, { method: "POST" });
  if (!copied.ok) throw new Error(`helper ${copied.status}`);
  return missing;
}

/** Without the helper: every photo as an ordinary download. */
export async function downloadPhotos(photos: Photo[]): Promise<Photo[]> {
  const { ready, missing } = await readPhotos(photos);
  for (const [index, { photo, blob }] of ready.entries()) {
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement("a"), { href: url, download: photoFileName(index, photo.name, blob.type) }).click();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    // Downloads started in one breath are dropped by the browser.
    await new Promise((resolve) => window.setTimeout(resolve, 200));
  }
  return missing;
}
