import assert from "node:assert/strict";
import test from "node:test";
import { applyTestEnv } from "./helpers/env";

test("only a browser that died is worth a second start, never a fault in the poster itself", async () => {
  applyTestEnv();
  (await import("../src/lib/env")).resetEnvCacheForTests();
  const { isDeadBrowserError } = await import("../src/lib/poster/renderPdf");
  // The live message of 2026-12-03, then Chromium's other way of saying it.
  assert.equal(isDeadBrowserError(new Error("page.setContent: Target page, context or browser has been closed\nCall log:")), true);
  assert.equal(isDeadBrowserError(new Error("page.pdf: Page crashed")), true);
  for (const message of ["page.setContent: Timeout 15000ms exceeded.", "ENOENT: no such file", "Trip database is not configured"]) {
    assert.equal(isDeadBrowserError(new Error(message)), false, message);
  }
});
