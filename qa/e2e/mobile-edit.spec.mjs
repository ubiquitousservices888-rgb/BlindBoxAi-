// Requires FFmpeg with libx264; executed by the existing qa:e2e release gate.
// Uses the isolated webServer and Chromium configured by Playwright.
// Uses a synthetic clip. No provider, cloud storage or queue requests leave the browser.
import { test, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { preview } from "../../lib/mobile-offer.mjs";
import { REVIEW_OBJECT_PREFIX } from "../../lib/hair-salon-asset.mjs";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  serviceWorkers: "block",
});

test("phone edit rejects changed stored bytes, retries once and stages only the edited copy", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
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
  const origin = new URL(baseURL).origin;
  let plan, stored, publicUrl, signedUrl;
  const accounts = { youtube: "UC" + "X".repeat(22), tiktok: "https://tiktok.com/@fixture" };
  const calls = [];
  let corrupt = true, probeUnavailable = false;
  await page.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const cors = { "access-control-allow-origin": origin };
    // The request is intercepted entirely. Only the signed test URL gets
    // permission to PUT; public URL readback has its own HEAD/GET branch.
    if (url.origin === new URL(REVIEW_OBJECT_PREFIX).origin) {
      if (req.method() === "HEAD" && url.href === publicUrl) {
        if (probeUnavailable) {
          probeUnavailable = false;
          return route.fulfill({ headers: cors, status: 503 });
        }
        return route.fulfill({ headers: cors, status: stored ? 200 : 404 });
      }
      if (req.method() === "OPTIONS" && url.href === signedUrl &&
          req.headers()["access-control-request-method"] === "PUT") {
        return route.fulfill({status: 204, headers: {
          ...cors,
          "access-control-allow-methods": "PUT",
          "access-control-allow-headers": "content-type, x-upsert",
        }});
      }
      if (req.method() === "PUT" && url.href === signedUrl) {
        assert.equal(req.headers()["x-upsert"], "false");
        calls.push("upload");
        const data = await new Response(req.postDataBuffer(), {
          headers: { "content-type": req.headers()["content-type"] },
        }).formData();
        stored = Buffer.from(await data.get("").arrayBuffer());
        assert.notDeepEqual(stored, clip);
        probeUnavailable = true;
        return route.abort("connectionreset"); // Stored, but PUT response lost.
      }
      if (req.method() === "GET" && url.href === publicUrl && stored) {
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
      plan = { ...preview(req.postDataJSON(), "5339000000"), accounts };
      return route.fulfill({ json: plan });
    }
    if (url.pathname === "/api/media/free-upload-ticket") {
      calls.push("ticket");
      const { path } = req.postDataJSON();
      publicUrl = REVIEW_OBJECT_PREFIX + path;
      signedUrl = publicUrl.replace("/object/public/", "/object/upload/sign/") + "?token=fixture";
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
  await expect(page.getByText("Check destinations")).toBeVisible({ timeout: 30_000 });
  await page.getByText("Check destinations").click();
  await expect(page.getByText(/Link review required/)).toBeVisible();
  await expect(page.getByText("YouTube Shorts · " + accounts.youtube, {exact:true})).toBeVisible();
  await expect(page.getByText("TikTok · " + accounts.tiktok, {exact:true})).toBeVisible();
  await expect(page.getByText(/Account unverified/)).toHaveCount(0);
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
