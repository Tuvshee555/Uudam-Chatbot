import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { thumb } from "../src/components/admin/tripReview/photoThumb";
import { MEDIA_ORIGIN, mediaUrl, mediaUrlsIn, PDF_PHOTO_TRANSFORM, pdfPhotosIn } from "../src/lib/mediaHost";
import { applyTestEnv } from "./helpers/env";

const HOST = "https://media.example.dev";
const OLD = "https://res.cloudinary.com/dbzydfkhc/image/upload/v1/uudam-travel-trips/a.jpg";

test("saved photos load from our host under the same path", () => {
  assert.equal(mediaUrl(OLD, HOST), `${HOST}/dbzydfkhc/image/upload/v1/uudam-travel-trips/a.jpg`);
  assert.equal(mediaUrl(OLD, ""), OLD, "off: Cloudinary as before");
});

test("other accounts, other hosts, and raw or private files are left alone", () => {
  for (const url of [
    "https://res.cloudinary.com/demo/image/upload/a.jpg",
    "https://res.cloudinary.com/dbzydfkhc/raw/upload/v1/passport.pdf",
    "https://res.cloudinary.com/dbzydfkhc/image/authenticated/s--x--/a.jpg",
    "https://example.org/a.jpg",
  ]) assert.equal(mediaUrl(url, HOST), url);
});

test("links inside poster HTML move too", () => {
  assert.equal(mediaUrlsIn(`<i style="background:url(${OLD})"></i>`, HOST), `<i style="background:url(${HOST}/dbzydfkhc/image/upload/v1/uudam-travel-trips/a.jpg)"></i>`);
});

test("a trip PDF loads its photos as JPEG; the address in its cache key is the old one", () => {
  assert.equal(PDF_PHOTO_TRANSFORM, "f_auto,q_auto:eco,w_1400,c_limit", "changing it redraws every stored PDF");
  const asked = OLD.replace("/upload/", `/upload/${PDF_PHOTO_TRANSFORM}/`);
  assert.equal(pdfPhotosIn(`url(${asked})`, HOST), `url(${HOST}/dbzydfkhc/image/upload/f_jpg,w_1200,c_limit/v1/uudam-travel-trips/a.jpg)`);
  assert.equal(pdfPhotosIn(`url(${asked})`, ""), `url(${asked})`);
  const unsplash = "https://images.unsplash.com/photo-1";
  assert.equal(pdfPhotosIn(`url(${unsplash}?auto=format&amp;w=1600)`, HOST), `url(${unsplash}?fm=jpg&amp;w=1600)`);
});

test("Messenger is given our host's address, still as the sharp poster JPEG", async () => {
  applyTestEnv();
  (await import("../src/lib/env")).resetEnvCacheForTests();
  const { toMessengerImageUrl } = await import("../src/lib/messenger");
  const sent = toMessengerImageUrl(OLD);
  assert.doesNotMatch(sent, /res\.cloudinary\.com/);
  assert.match(sent, /\/dbzydfkhc\/image\/upload\/f_jpg,q_100,c_limit,w_2160,h_8192\/v1\//);
  assert.equal(toMessengerImageUrl(sent), sent, "never transformed twice");
});

test("admin thumbnails come from our host", () => {
  assert.doesNotMatch(thumb(OLD, 160, 120), /res\.cloudinary\.com/);
});

test("uploads go to our service only when its key is set, and the Cloudinary keys stay Cloudinary's", async () => {
  applyTestEnv({ CLOUDINARY_CLOUD_NAME: "cloud", CLOUDINARY_API_KEY: "ck", CLOUDINARY_API_SECRET: "cs" });
  (await import("../src/lib/env")).resetEnvCacheForTests();
  const { signUploadParams, uploadTarget } = await import("../src/lib/mediaUpload");
  delete process.env.MEDIA_API_KEY;
  delete process.env.MEDIA_API_SECRET;
  assert.deepEqual(uploadTarget(), { uploadOrigin: "https://api.cloudinary.com", cloudName: "cloud", apiKey: "ck", apiSecret: "cs" });
  process.env.MEDIA_API_KEY = "mk";
  process.env.MEDIA_API_SECRET = "ms";
  assert.deepEqual(uploadTarget(), { uploadOrigin: MEDIA_ORIGIN, cloudName: "dbzydfkhc", apiKey: "mk", apiSecret: "ms" });
  delete process.env.MEDIA_API_KEY;
  delete process.env.MEDIA_API_SECRET;
  assert.equal(signUploadParams({ timestamp: 5, folder: "f" }, "s"), createHash("sha256").update("folder=f&timestamp=5s").digest("hex"));
});

test("a photo on our host counts as ours everywhere a Cloudinary one did, and is hidden the same way", async () => {
  const own = `${MEDIA_ORIGIN}/dbzydfkhc/image/upload/v2/uudam-travel-trips/b.jpg`;
  const { isHostedPhotoUrl } = await import("../src/lib/tripPhotoEdit");
  const { isPublicFileUrl } = await import("../src/lib/customerImageAccess");
  const { photoKey } = await import("../src/lib/catalogue/photos");
  assert.equal(isHostedPhotoUrl(own), true);
  assert.equal(isHostedPhotoUrl(`${MEDIA_ORIGIN}.evil.example/dbzydfkhc/image/upload/b.jpg`), false);
  assert.equal(isPublicFileUrl(own), true);
  assert.equal(photoKey(own), photoKey(own.replace(MEDIA_ORIGIN, "https://res.cloudinary.com")), "the same photo under either address");
});
