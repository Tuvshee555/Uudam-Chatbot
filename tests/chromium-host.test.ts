import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LEFTOVER_AFTER_MS, tidyChromiumLeftovers } from "../src/lib/chromiumHost";

test("old browser leftovers go; the unpacked browser, a running browser's files and other files stay", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "host-"));
  try {
    const old = new Date(Date.now() - LEFTOVER_AFTER_MS - 60_000);
    for (const name of ["playwright_chromiumdev_profile-old", "playwright_chromiumdev_profile-running", "fonts"]) await mkdir(path.join(dir, name));
    for (const name of [".org.chromium.Chromium.old", "core.chromium.27", "core.chromium.running", "chromium", "libvk_swiftshader.so", "customer.pdf"]) await writeFile(path.join(dir, name), "x");
    for (const name of await readdir(dir)) if (!name.endsWith("running")) await utimes(path.join(dir, name), old, old);
    assert.equal(await tidyChromiumLeftovers(dir, Date.now(), true), 4, "a fresh core dump goes too: they filled the live server's disk (2026-12-03)");
    assert.deepEqual((await readdir(dir)).sort(), ["chromium", "customer.pdf", "fonts", "libvk_swiftshader.so", "playwright_chromiumdev_profile-running"]);
    assert.equal(await tidyChromiumLeftovers(dir, Date.now(), false), 0, "a developer machine is never touched");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
