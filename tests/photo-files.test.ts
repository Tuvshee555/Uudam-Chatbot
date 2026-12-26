/** Passport photos as separate files (src/lib/photoFiles.ts) and the helper that copies them (public/zurag-huulagch.cmd). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { HELPER_URL, onePerPassport, photoFileName } from "../src/lib/photoFiles";

const helper = readFileSync(new URL("../public/zurag-huulagch.cmd", import.meta.url), "utf8");

test("the helper accepts every name the page gives a file, and nothing that leaves its folder", () => {
  const pattern = new RegExp(/\$name -match '([^']+)'/.exec(helper)![1]);
  const names: Array<[string, string]> = [["TEST PERSON", "image/jpeg"], ["", "image/png"], ["Нэр/Овог: \"Х\"?", "image/webp"], ["A".repeat(200), "application/pdf"], ["Dot. ", "image/jpeg; charset=binary"], ["..\\..\\x", "application/octet-stream"]];
  names.forEach(([name, type], index) => {
    const file = photoFileName(index, name, type);
    assert.ok(pattern.test(file) && !/[\\/:*?"<>|]/.test(file) && file.length < 80, file);
  });
  assert.equal(photoFileName(1, "Нэр/Овог: \"Х\"?", "image/webp"), "2. Нэр Овог Х.webp");
});

test("the page and the helper speak on one address, and only our own pages are answered", () => {
  assert.ok(helper.includes(`Prefixes.Add('${HELPER_URL}/')`));
  assert.deepEqual([.../\$origins = @\(([^)]*)\)/.exec(helper)![1].matchAll(/'([^']+)'/g)].map((found) => found[1]), ["https://uudam-chatbot.vercel.app", "https://magnai-chatbot.vercel.app"]);
});

test("the same passport once; a photo that could not be read stays", () => {
  assert.deepEqual(onePerPassport(["E1", "", "e 1", "E2", ""], (item) => item), ["E1", "", "E2", ""]);
});

test("the helper is a Windows file: its lines end the Windows way", () => {
  assert.ok(!/[^\r]\n/.test(helper));
});
