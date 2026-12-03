import assert from "node:assert/strict";
import test from "node:test";
import { applyTestEnv } from "./helpers/env";

applyTestEnv();

const PDF = Buffer.from("%PDF-1.7 a trip");

/** An in-memory Neon (the two tables) and media service. */
async function setup(options: { key?: boolean; uploads?: boolean } = {}) {
  (await import("../src/lib/env")).resetEnvCacheForTests();
  const cache = await import("../src/lib/poster/pdfCache");
  const { MEDIA_ORIGIN } = await import("../src/lib/mediaHost");
  const files = new Map<string, Buffer>();
  const neonPdf = new Map<string, { hash: string; pdf: Buffer }>();
  const index = new Map<string, { hash: string; media_key: string }>();
  const query = (async (sql: string, values: unknown[] = []) => {
    const [poster, hash, third] = values as [string, string, never];
    if (/^SELECT media_key FROM poster_pdf_files WHERE poster_id=\$1 AND hash/.test(sql)) return { rows: index.get(poster)?.hash === hash ? [index.get(poster)] : [] };
    if (/^SELECT media_key/.test(sql)) return { rows: index.has(poster) ? [index.get(poster)] : [] };
    if (/^INSERT INTO poster_pdf_files/.test(sql)) { index.set(poster, { hash, media_key: third }); return { rows: [] }; }
    if (/^SELECT pdf/.test(sql)) return { rows: neonPdf.get(poster)?.hash === hash ? [neonPdf.get(poster)] : [] };
    if (/^DELETE FROM poster_pdf_cache/.test(sql)) { neonPdf.delete(poster); return { rows: [] }; }
    if (/^INSERT INTO poster_pdf_cache/.test(sql)) { neonPdf.set(poster, { hash, pdf: third }); return { rows: [] }; }
    throw new Error(`unexpected sql ${sql}`);
  }) as never;
  const fetcher = (async (url: string, init?: RequestInit) => {
    const at = new URL(String(url));
    const body = init?.body as FormData | undefined;
    if (at.pathname.endsWith("/raw/upload")) {
      if (options.uploads === false) return new Response("{}", { status: 500 });
      assert.equal(body!.get("type"), "authenticated", "never a public file");
      const bytes = Buffer.from(await (body!.get("file") as Blob).arrayBuffer());
      files.set(`${body!.get("public_id")}.pdf`, bytes);
      return Response.json({ bytes: bytes.length });
    }
    if (at.pathname.endsWith("/raw/destroy")) { files.delete(String(body!.get("public_id"))); return Response.json({ result: "ok" }); }
    assert.equal(at.searchParams.get("type"), "authenticated");
    const found = files.get(`${at.searchParams.get("public_id")}.pdf`);
    return found ? new Response(new Uint8Array(found)) : new Response(null, { status: 404 });
  }) as typeof fetch;
  const target = () => (options.key === false ? null : { uploadOrigin: MEDIA_ORIGIN, cloudName: "c", apiKey: "k", apiSecret: "s" });
  return { cache, deps: { query, fetch: fetcher, target }, files, neonPdf, index };
}

test("a drawn PDF is kept as a private file, not in Neon, and read back for the same content only", async () => {
  const { cache, deps, files, neonPdf } = await setup();
  await cache.storeCachedPdf("p1", "h1", PDF, deps);
  assert.equal(files.size, 1);
  assert.equal(neonPdf.size, 0);
  assert.deepEqual(await cache.readCachedPdf("p1", "h1", deps), PDF);
  assert.equal(await cache.readCachedPdf("p1", "other", deps), null);
});

test("a new version of a poster replaces the old file", async () => {
  const { cache, deps, files } = await setup();
  await cache.storeCachedPdf("p1", "h1", PDF, deps);
  await cache.storeCachedPdf("p1", "h2", PDF, deps);
  assert.deepEqual([...files.keys()], [`${cache.pdfFileKey("p1", "h2")}.pdf`]);
});

test("when the service refuses the file or has no key, the PDF is kept in Neon as before", async () => {
  for (const options of [{ uploads: false }, { key: false }]) {
    const { cache, deps, neonPdf } = await setup(options);
    await cache.storeCachedPdf("p1", "h1", PDF, deps);
    assert.equal(neonPdf.size, 1);
    assert.deepEqual(await cache.readCachedPdf("p1", "h1", deps), PDF);
  }
});

test("a PDF still in Neon is served; a lost file means a redraw, never an empty PDF", async () => {
  const { cache, deps, files, neonPdf } = await setup();
  neonPdf.set("p1", { hash: "h1", pdf: PDF });
  assert.deepEqual(await cache.readCachedPdf("p1", "h1", deps), PDF);
  await cache.storeCachedPdf("p2", "h1", PDF, deps);
  files.clear();
  assert.equal(await cache.readCachedPdf("p2", "h1", deps), null);
});
