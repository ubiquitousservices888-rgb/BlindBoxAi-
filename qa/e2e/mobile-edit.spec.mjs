// Executed by the existing qa:e2e release gate; no FFmpeg runtime required.
// Uses the isolated webServer and Chromium configured by Playwright.
// Uses a synthetic clip. No provider, cloud storage or queue requests leave the browser.
import { test, expect } from "@playwright/test";
import assert from "node:assert/strict";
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
  // Synthetic 4-second 360x640 H.264 clip: flat blue, then a mint rectangle.
  // Generated offline using FFmpeg's color/drawbox filters and libx264.
  // Keeping the small fixture inline avoids network, provider or encoder setup.
  const clip = Buffer.from(
    "AAAAJGZ0eXBpc29tAAACAGlzb21pc282aXNvMmF2YzFtcDQxAAAC7W1vb3YAAABsbXZoZAAAAAAAAAAAAAAAAAAAA+gAAAAAAAEA" +
    "AAEAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAIAAAHwdHJhawAAAFx0a2hkAAAAAwAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAA" +
    "AQAAAAAAAAAAAAAAAAAAQAAAAAFoAAACgAAAAAABjG1kaWEAAAAgbWRoZAAAAAAAAAAAAAAAAAAAMAAAAAAAVcQAAAAAAC1oZGxy" +
    "AAAAAAAAAAB2aWRlAAAAAAAAAAAAAAAAVmlkZW9IYW5kbGVyAAAAATdtaW5mAAAAFHZtaGQAAAABAAAAAAAAAAAAAAAkZGluZgAA" +
    "ABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAAD3c3RibAAAAKtzdHNkAAAAAAAAAAEAAACbYXZjMQAAAAAAAAABAAAAAAAAAAAA" +
    "AAAAAAAAAAFoAoAASAAAAEgAAAAAAAAAARVMYXZjNjEuMTkuMTAxIGxpYngyNjQAAAAAAAAAAAAAABj//wAAADVhdmNDAWQAFv/h" +
    "ABpnZAAWrNlBcFHl8BEAAAMAAQAAAwAYDxYtlgEABGjvlyz9+PgAAAAAEHBhc3AAAAABAAAAAQAAABBzdHRzAAAAAAAAAAAAAAAQ" +
    "c3RzYwAAAAAAAAAAAAAAFHN0c3oAAAAAAAAAAAAAAAAAAAAQc3RjbwAAAAAAAAAAAAAAKG12ZXgAAAAgdHJleAAAAAAAAAABAAAA" +
    "AQAAAAAAAAAAAAAAAAAAAGF1ZHRhAAAAWW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALGlsc3QA" +
    "AAAkqXRvbwAAABxkYXRhAAAAAQAAAABMYXZmNjEuNy4xMDMAAAHwbW9vZgAAABBtZmhkAAAAAAAAAAEAAAHYdHJhZgAAACR0Zmhk" +
    "AAAAOQAAAAEAAAAAAAADEQAABAAAAAMYAQEAAAAAABR0ZmR0AQAAAAAAAAAAAAAAAAABmHRydW4AAAoFAAAAMAAAAfgCAAAAAAAD" +
    "GAAACAAAAAAUAAAUAAAAABIAAAgAAAAAEgAAAAAAAAASAAAEAAAAABUAABQAAAAAFAAACAAAAAASAAAAAAAAABIAAAQAAAAAFQAA" +
    "FAAAAAAUAAAIAAAAABIAAAAAAAAAEgAABAAAAAAVAAAUAAAAABQAAAgAAAAAEgAAAAAAAAASAAAEAAAAABUAABQAAAAAFAAACAAA" +
    "AAASAAAAAAAAABIAAAQAAAAAmwAAFAAAAAApAAAIAAAAABIAAAAAAAAAJwAABAAAAAAVAAAUAAAAABQAAAgAAAAAEgAAAAAAAAAS" +
    "AAAEAAAAABUAABQAAAAAFAAACAAAAAASAAAAAAAAABIAAAQAAAAAFQAAFAAAAAAUAAAIAAAAABIAAAAAAAAAEgAABAAAAAAVAAAU" +
    "AAAAABQAAAgAAAAAEgAAAAAAAAASAAAEAAAAABUAABQAAAAAFAAACAAAAAASAAAAAAAAABIAAAQAAAAAFgAAEAAAAAAUAAAEAAAA" +
    "ABIAAAQAAAAHWG1kYXQAAAKuBgX//6rcRem95tlIt5Ys2CDZI+7veDI2NCAtIGNvcmUgMTY0IHIzMTA4IDMxZTE5ZjkgLSBILjI2" +
    "NC9NUEVHLTQgQVZDIGNvZGVjIC0gQ29weWxlZnQgMjAwMy0yMDIzIC0gaHR0cDovL3d3dy52aWRlb2xhbi5vcmcveDI2NC5odG1s" +
    "IC0gb3B0aW9uczogY2FiYWM9MSByZWY9MSBkZWJsb2NrPTE6MDowIGFuYWx5c2U9MHgzOjB4MTEzIG1lPWhleCBzdWJtZT0yIHBz" +
    "eT0xIHBzeV9yZD0xLjAwOjAuMDAgbWl4ZWRfcmVmPTAgbWVfcmFuZ2U9MTYgY2hyb21hX21lPTEgdHJlbGxpcz0wIDh4OGRjdD0x" +
    "IGNxbT0wIGRlYWR6b25lPTIxLDExIGZhc3RfcHNraXA9MSBjaHJvbWFfcXBfb2Zmc2V0PTAgdGhyZWFkcz0xMyBsb29rYWhlYWRf" +
    "dGhyZWFkcz00IHNsaWNlZF90aHJlYWRzPTAgbnI9MCBkZWNpbWF0ZT0xIGludGVybGFjZWQ9MCBibHVyYXlfY29tcGF0PTAgY29u" +
    "c3RyYWluZWRfaW50cmE9MCBiZnJhbWVzPTMgYl9weXJhbWlkPTIgYl9hZGFwdD0xIGJfYmlhcz0wIGRpcmVjdD0xIHdlaWdodGI9" +
    "MSBvcGVuX2dvcD0wIHdlaWdodHA9MSBrZXlpbnQ9MjUwIGtleWludF9taW49MTIgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0w" +
    "IHJjX2xvb2thaGVhZD0xMCByYz1jcmYgbWJ0cmVlPTEgY3JmPTI3LjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3Rl" +
    "cD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAABiZYiEABD/0nge76TzKKh67uIiojrhe4E6gzEJMc0Cw3IIFjBEgQAAAwAE" +
    "DFst52hR/5jumAAngAAohaBLi/2wlEamjYAAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMAPaEAAAAQQZokGIIf/p4QAAADAAAG" +
    "9AAAAA5BnkJCG/8AAAMAAAMB3QAAAA4BnmFEM/8AAAMAAAMCPgAAAA4BnmNEM/8AAAMAAAMCPwAAABFBmmg0TEEP/p4QAAADAAAG" +
    "9QAAABBBnoZFESw3/wAAAwAAAwHdAAAADgGepUQz/wAAAwAAAwI/AAAADgGep0Qz/wAAAwAAAwI+AAAAEUGarDRMQQ/+nhAAAAMA" +
    "AAb0AAAAEEGeykUVLDf/AAADAAADAd0AAAAOAZ7pRDP/AAADAAADAj4AAAAOAZ7rRDP/AAADAAADAj4AAAARQZrwNExBD/6eEAAA" +
    "AwAABvUAAAAQQZ8ORRUsN/8AAAMAAAMB3QAAAA4Bny1EM/8AAAMAAAMCPwAAAA4Bny9EM/8AAAMAAAMCPgAAABFBmzQ0TEEP/p4Q" +
    "AAADAAAG9AAAABBBn1JFFSw3/wAAAwAAAwHdAAAADgGfcUQz/wAAAwAAAwI+AAAADgGfc0Qz/wAAAwAAAwI+AAAAl0GbeDRMQQ/+" +
    "nhAACo77+Glh7ABbP///Dx5/DG0Iu+WmBamnzDbK4oS2AfIRlVtr8vNaYUhXGc3Thm1Kju+41dg/nvtZEGB9Oc2x/qVr8Pn89Q30" +
    "4dyP8zmggGOTDOukNvVxoUSYBnpUsIbUl+NSPyDpINkQN8NgHP/glDyEBDvjWllYridWUwf2CnfINES/Ok9WkwgAD0kAAAAlQZ+W" +
    "RRUsN/8AAtek8thOAxBRgAMHHtU3QK4OhN9oGUH4FoAPmAAAAA4Bn7VEM/8AAAMAAAMCPwAAACMBn7dEM/8AA2FxcsiVZkw5AAuY" +
    "VtS8Bd+Op1O/nyksxACVgQAAABFBm7w0TEEP/p4QAAADAAAG9AAAABBBn9pFFSw3/wAAAwAAAwHdAAAADgGf+UQz/wAAAwAAAwI+" +
    "AAAADgGf+0Qz/wAAAwAAAwI/AAAAEUGb4DRMQQ/+nhAAAAMAAAb1AAAAEEGeHkUVLDf/AAADAAADAd0AAAAOAZ49RDP/AAADAAAD" +
    "Aj4AAAAOAZ4/RDP/AAADAAADAj8AAAARQZokNExBD/6eEAAAAwAABvQAAAAQQZ5CRRUsN/8AAAMAAAMB3QAAAA4BnmFEM/8AAAMA" +
    "AAMCPgAAAA4BnmNEM/8AAAMAAAMCPwAAABFBmmg0TEEP/p4QAAADAAAG9QAAABBBnoZFFSw3/wAAAwAAAwHdAAAADgGepUQz/wAA" +
    "AwAAAwI/AAAADgGep0Qz/wAAAwAAAwI+AAAAEUGarDRMQ//+jLAAAAMAAAb8AAAAEEGeykUVLDf/AAADAAADAd0AAAAOAZ7pRDP/" +
    "AAADAAADAj4AAAAOAZ7rRDP/AAADAAADAj4AAAASQZrvNExDP/3hAAADAAADAGpBAAAAEEGfDUUVLDf/AAADAAADAd0AAAAOAZ8u" +
    "RDP/AAADAAADAj8AAABDbWZyYQAAACt0ZnJhAQAAAAAAAAEAAAAAAAAAAQAAAAAAAAgAAAAAAAAAAxEBAQEAAAAQbWZybwAAAAAA" +
    "AABD",
    "base64",
  );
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
