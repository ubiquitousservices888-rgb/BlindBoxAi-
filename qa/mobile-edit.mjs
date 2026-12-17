// Requires FFmpeg with libx264. Run next dev on localhost:3051, then
// CHROMIUM_PATH=/usr/bin/chromium node --test qa/mobile-edit.mjs
// Uses a synthetic clip. No provider, cloud storage or queue requests leave the browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { preview } from "../lib/mobile-offer.mjs";
import { REVIEW_OBJECT_PREFIX } from "../lib/hair-salon-asset.mjs";

test("phone edit rejects changed stored bytes, retries once and stages only the edited copy", async (t) => {
  const clip = execFileSync("ffmpeg", [
    "-nostdin",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=360x640:r=25:d=4",
    "-c:v",
    "libx264",
    "-movflags",
    "frag_keyframe+empty_moov",
    "-f",
    "mp4",
    "pipe:1",
  ]);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const origin = "http://localhost:3051";
  let plan, stored, publicUrl;
  const calls = [];
  let corrupt = true, probeUnavailable = false;
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const cors = { "access-control-allow-origin": origin };
    if (url.origin === new URL(REVIEW_OBJECT_PREFIX).origin) {
      if (req.method() === "HEAD" && url.href === publicUrl) {
        if (probeUnavailable) {
          probeUnavailable = false;
          return route.fulfill({ headers: cors, status: 503 });
        }
        return route.fulfill({ headers: cors, status: stored ? 200 : 404 });
      }
      if (req.method() === "PUT") {
        calls.push("upload");
        const data = await new Response(req.postDataBuffer(), {
          headers: { "content-type": req.headers()["content-type"] },
        }).formData();
        stored = Buffer.from(await data.get("").arrayBuffer());
        assert.notDeepEqual(stored, clip);
        probeUnavailable = true;
        return route.abort("connectionreset"); // Stored, but PUT response lost.
      }
      if (url.href === publicUrl && stored) {
        const bytes = Buffer.from(stored);
        if (corrupt) bytes[0] ^= 1;
        return route.fulfill({
          headers: { ...cors, "content-length": String(bytes.length) },
          contentType: "video/mp4",
          body: bytes,
        });
      }
    }
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/media/edit-preview") {
      plan = preview(req.postDataJSON(), "5339000000");
      return route.fulfill({ json: plan });
    }
    if (url.pathname === "/api/media/free-upload-ticket") {
      calls.push("ticket");
      const { path } = req.postDataJSON();
      publicUrl = REVIEW_OBJECT_PREFIX + path;
      const signedUrl = publicUrl.replace("/object/public/", "/object/upload/sign/") + "?token=fixture";
      return route.fulfill({ json: { path, publicUrl, signedUrl } });
    }
    if (url.pathname === "/api/owner/stage-review") {
      calls.push("stage");
      const input = req.postDataJSON();
      assert.equal(input.videoUrl, publicUrl);
      assert.equal(input.sizeBytes, stored.length);
      return route.fulfill({
        json: {
          ...input,
          state: "READY_FOR_REVIEW",
          approved: false,
          researchRunId: plan.run,
          campaignId: "bb-" + plan.run,
        },
      });
    }
    if (url.pathname.startsWith("/api/")) return route.abort();
    return route.continue();
  });
  await page.goto(origin + "/media-upload");
  await page.getByText("Reject optional analytics").click();
  await page.locator("input[type=password]").fill("disposable");
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles({ name: "labubu-hair-salon.mp4", mimeType: "video/mp4", buffer: clip });
  await page.getByLabel(/Make a silent/).check();
  await page.getByText("Create edited preview").click();
  await page.getByText("Check destinations").click();
  await page.getByText(/Link review required/).waitFor();
  assert.deepEqual(calls, []);
  await page.getByLabel(/I checked the edit/).check();
  await page.getByText("Upload & stage for research", { exact: true }).click();
  await page.getByText("Retry upload", { exact: true }).waitFor();
  assert.deepEqual(calls, ["ticket", "upload"]);
  await page.getByText("Retry upload", { exact: true }).click();
  await page.getByText(/Stored video differs/).waitFor();
  assert.deepEqual(calls, ["ticket", "upload", "ticket"]);
  assert.equal(await page.locator('input[type=file]').first().isDisabled(),true);
  assert.equal(await page.locator('form select').first().isDisabled(),true);
  corrupt = false;
  await page.getByText("Retry research staging only").click();
  await page.getByText("Ready for owner review.", { exact: true }).waitFor();
  assert.deepEqual(calls, ["ticket", "upload", "ticket", "stage"]);
});
