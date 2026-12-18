// Executed by the existing qa:e2e release gate; no FFmpeg runtime required.
// Uses the isolated webServer and Chromium configured by Playwright.
// Uses a synthetic clip. No provider, cloud storage or queue requests leave the browser.
import { test, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { preview } from "../../lib/mobile-offer.mjs";
import { REVIEW_OBJECT_PREFIX } from "../../lib/hair-salon-asset.mjs";

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  serviceWorkers: "block",
});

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

async function isolatedEditor(page,baseURL,buffer) {
  const origin=new URL(baseURL).origin;
  await page.route("**/*",route=>{
    const url=new URL(route.request().url());
    if (url.origin!==origin || url.pathname.startsWith("/api/")) return route.abort();
    return route.continue();
  });
  await page.goto(origin+"/media-upload");
  await page.getByText("Reject optional analytics").click();
  await page.locator("input[type=file]").first().setInputFiles({name:"card-check.mp4",mimeType:"video/mp4",buffer});
}

test("audio-only MP4 stops before an edit can be saved or staged",async ({page,baseURL})=>{
  // Two seconds of silent AAC, generated offline. No private media or runtime encoder.
  const audio=Buffer.from(
    "AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAA5Jtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAH0AABAAABAAAAAAAA" +
    "AAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACvXRy" +
    "YWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAH0AAAAAAAAAAAAAAAAQEAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAA" +
    "AAAAAAAAAEAAAAAAAAAAAAAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAB9AAAAQAAAEAAAAAAjVtZGlhAAAAIG1kaGQAAAAA" +
    "AAAAAAAAAAAAAD6AAACBAFXEAAAAAAAtaGRscgAAAAAAAAAAc291bgAAAAAAAAAAAAAAAFNvdW5kSGFuZGxlcgAAAAHgbWluZgAA" +
    "ABBzbWhkAAAAAAAAAAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAAGkc3RibAAAAH5zdHNkAAAAAAAAAAEA" +
    "AABubXA0YQAAAAAAAAABAAAAAAAAAAAAAQAQAAAAAD6AAAAAAAA2ZXNkcwAAAAADgICAJQABAASAgIAXQBUAAAAAAQ2IAAACQQWA" +
    "gIAFFAhW5QAGgICAAQIAAAAUYnRydAAAAAAAAQ2IAAACQQAAACBzdHRzAAAAAAAAAAIAAAAgAAAEAAAAAAEAAAEAAAAAHHN0c2MA" +
    "AAAAAAAAAQAAAAEAAAAhAAAAAQAAAJhzdHN6AAAAAAAAAAAAAAAhAAAAFQAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAE" +
    "AAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAA" +
    "BAAAAAQAAAAEAAAABAAAAAQAAAAEAAAAFHN0Y28AAAAAAAAAAQAAA74AAAAac2dwZAEAAAByb2xsAAAAAgAAAAH//wAAABxzYmdw" +
    "AAAAAHJvbGwAAAABAAAAIQAAAAEAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAA" +
    "ACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYxLjcuMTAzAAAACGZyZWUAAACdbWRhdN4CAExhdmM2MS4xOS4xMDEA" +
    "AjBADgEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARgg" +
    "BwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAHARggBwEYIAcBGCAH",
    "base64",
  );
  await isolatedEditor(page,baseURL,audio);
  await page.getByLabel(/Make a silent/).check();
  await page.getByText("Create edited preview").click();
  await expect(page.getByText(/MP4 with a video track/)).toBeVisible({timeout:15000});
  await expect(page.getByText("Save edited MP4")).toHaveCount(0);
  await expect(page.getByText("Check destinations")).toHaveCount(0);
});

test("multi-cut preview reports the duration of the encoded MP4",async ({page,baseURL})=>{
  await isolatedEditor(page,baseURL,clip);
  await page.locator("form textarea").fill("1\n00:00:00,200 --> 00:00:00,900\nFirst\n\n2\n00:00:03,000 --> 00:00:03,700\nSecond");
  await page.getByText("Create edited preview").click();
  const video=page.locator("form video");
  await expect(video).toBeVisible({timeout:20000});
  await expect.poll(()=>video.evaluate(v=>v.readyState)).toBeGreaterThan(0);
  const encoded=await video.evaluate(v=>v.duration);
  expect(encoded).toBeGreaterThan(1);
  expect(encoded).toBeLessThan(4);
  await expect(page.locator("form")).toContainText(encoded.toFixed(1)+" seconds");
});

test("phone edit rejects changed stored bytes, retries once and stages only the edited copy", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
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

for (const isMobile of [false, true]) {
  test.describe(isMobile ? "phone browser" : "desktop browser", () => {
    test.use({ isMobile, hasTouch: isMobile });

    for (const fixture of [
      { name: "valid", bytes: clip },
      { name: "truncated", bytes: clip.subarray(0, 256), error: /damaged|truncated|unsupported/ },
      { name: "incompatible", bytes: Buffer.from("This is not a playable video."), error: /damaged|truncated|unsupported/ },
    ]) {
      test(`finished MP4: ${fixture.name}`, async ({ page, baseURL }) => {
        const origin = new URL(baseURL).origin;
        let ticket, stored;
        const path = "media/review/sha256-" + createHash("sha256").update(clip).digest("hex") + ".mp4";
        const publicUrl = REVIEW_OBJECT_PREFIX + path;
        const signedUrl = publicUrl.replace("/object/public/", "/object/upload/sign/") + "?token=fixture";
        const run = "rv-" + createHash("sha256").update(publicUrl).digest("hex").slice(0, 16);
        const calls = [];
        await page.route("**/*", async route => {
          const url = new URL(route.request().url());
          const req = route.request();
          const cors = { "access-control-allow-origin": origin };
          if (url.href === publicUrl && req.method() === "HEAD")
            return route.fulfill({ status: stored ? 200 : 404, headers: cors });
          if (url.href === publicUrl && stored)
            return route.fulfill({ contentType: "video/mp4", headers: { ...cors, "content-length": String(stored.length) }, body: stored });
          if (url.href === signedUrl && req.method() === "OPTIONS")
            return route.fulfill({ status: 204, headers: {
              ...cors, "access-control-allow-methods": "PUT", "access-control-allow-headers": "content-type, x-upsert",
            } });
          if (url.href === signedUrl && req.method() === "PUT") {
            calls.push("put");
            assert.equal(req.headers()["x-upsert"], "false");
            const form = await new Response(req.postDataBuffer(), { headers: { "content-type": req.headers()["content-type"] } }).formData();
            assert.equal(form.get("").type, "video/mp4");
            stored = Buffer.from(await form.get("").arrayBuffer());
            assert.deepEqual(stored, clip);
            return route.abort("connectionreset");
          }
          if (url.origin !== origin) return route.abort();
          if (url.pathname === "/api/media/free-upload-ticket") {
            ticket = req.postDataJSON();
            calls.push("ticket");
            return route.fulfill({ json: { path, publicUrl, signedUrl } });
          }
          if (url.pathname === "/api/owner/stage-review") {
            calls.push("stage");
            const input = req.postDataJSON();
            assert.equal(input.videoUrl, publicUrl);
            assert.equal(input.sizeBytes, clip.length);
            assert.equal(input.width, 360);
            assert.equal(input.height, 640);
            assert.ok(Math.abs(input.durationSeconds - 4) < 0.2);
            return route.fulfill({ json: {
              ...input, state: "READY_FOR_REVIEW", approved: false, researchRunId: run, campaignId: "bb-" + run,
            } });
          }
          if (url.pathname.startsWith("/api/")) return route.abort();
          return route.continue();
        });
        const simulateStageTimeout = isMobile && !fixture.error;
        if (simulateStageTimeout) {
          await page.addInitScript(() => {
            const fetchOriginal = window.fetch.bind(window);
            let timedOut = false;
            window.fetch = (url, options) => {
              if (url === "/api/owner/stage-review" && !timedOut) {
                timedOut = true;
                return Promise.reject(new DOMException("Fixture deadline", "TimeoutError"));
              }
              return fetchOriginal(url, options);
            };
          });
        }
        await page.goto(origin + "/media-upload");
        await page.getByText("Reject optional analytics").click();
        await page.getByLabel("Video preparation").selectOption("finished");
        await page.getByLabel("Owner upload code").fill("disposable");
        await page.locator("input[type=file]").setInputFiles({
          name: "renamed.mp4", mimeType: "application/octet-stream", buffer: fixture.bytes,
        });
        await page.getByText("Upload & stage for research", { exact: true }).click();
        if (fixture.error) {
          await expect(page.locator("form").getByRole("alert")).toHaveText(fixture.error);
          assert.equal(ticket, undefined);
        } else {
          if (simulateStageTimeout) {
            await expect(page.locator("form").getByRole("alert")).toContainText("Research staging or verification timed out.");
            assert.deepEqual(calls, ["ticket", "put"]);
            await page.getByRole("button", { name: "Retry research staging only" }).click();
          }
          await expect(page.getByText("Ready for owner review.", { exact: true })).toBeVisible();
          assert.deepEqual(ticket, { path, sizeBytes: clip.length });
          assert.deepEqual(calls, ["ticket", "put", "stage"]);
        }
      });
    }
  });
}
