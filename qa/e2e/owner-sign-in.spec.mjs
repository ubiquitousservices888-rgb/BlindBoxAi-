import { expect, test } from "@playwright/test";

test.use({ trace: "off", screenshot: "off", video: "off" });

test("mobile owner sign-in reads autofill and recovers after a stalled request", async ({ page }) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 390, height: 844 });
  let attempts = 0;
  let leaked = false;
  page.on("console", (message) => { if (message.text().includes("disposable-fixture")) leaked = true; });
  await page.route("**/api/owner/**", async (route) => {
    const request = route.request();
    if (new URL(request.url()).pathname !== "/api/owner/dashboard") {
      return route.fulfill({ json: { items: [] } });
    }
    attempts++;
    expect(request.headers().authorization === "Bearer disposable-fixture").toBe(true);
    expect(request.url().includes("disposable-fixture")).toBe(false);
    if (attempts === 1) return route.fulfill({ status: 401, json: {} });
    if (attempts === 2) return; // Leave pending until the browser aborts it.
    return route.fulfill({ json: { epnClicks: [], notifications: [] } });
  });
  await page.goto("/owner-dashboard");
  const reject = page.getByRole("button", { name: "Reject optional analytics" });
  await reject.click();
  await expect(reject).toBeHidden();
  await page.clock.install();
  const submit = page.getByRole("button", { name: "Open dashboard", exact: true });
  await expect(submit).toBeEnabled();
  const field = page.getByLabel("Owner access code");
  await field.fill("   ");
  await submit.click();
  await expect(page.getByText("Enter your owner access code.")).toBeVisible();
  expect(attempts).toBe(0);
  await field.evaluate((input) => { input.value = "disposable-fixture"; });
  await submit.click();
  await expect(page.getByText("Invalid owner code.")).toBeVisible();
  await expect(page.getByText("Owner video control")).toHaveCount(0);
  expect(attempts).toBe(1);
  await field.press("Enter");
  await expect(page.getByRole("button", { name: "Opening…" })).toBeDisabled();
  await expect.poll(() => attempts).toBe(2);
  await page.clock.fastForward(20_000);
  await expect(page.getByText(/Dashboard timed out/)).toBeVisible({ timeout: 25_000 });
  await submit.click();
  await expect(page.getByText("Owner video control")).toBeVisible();
  await expect(page.locator('a[href="/media-upload"]')).toHaveCount(0);
  expect(attempts).toBe(3);
  expect(leaked).toBe(false);
});

test("review queue aborts, retries, coalesces refreshes and expires the session", async ({ page }) => {
  let calls = 0;
  let pendingRetry;
  await page.route("**/api/owner/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path !== "/api/owner/review-queue") return route.fulfill({ json: { epnClicks: [], notifications: [] } });
    calls++;
    if (calls === 1 || calls === 3) return;
    if (calls === 2) {
      pendingRetry = route;
      return;
    }
    if (calls === 4) return route.fulfill({ body: "invalid" });
    if (calls === 5) return route.fulfill({ json: { items: null } });
    if (calls === 6) return route.fulfill({ status: 503, body: "offline" });
    if (calls === 7) return route.fulfill({ status: 401, body: "" });
    return route.fulfill({ json: { items: [] } });
  });
  await page.goto("/owner-dashboard");
  await page.getByRole("button", { name: "Reject optional analytics" }).click();
  await page.clock.install();
  await page.getByLabel("Owner access code").fill("fixture");
  await page.getByRole("button", { name: "Open dashboard", exact: true }).click();
  const refresh = page.getByRole("button", { name: "Refresh now", exact: true });
  await expect.poll(() => calls).toBe(1);
  await page.clock.fastForward(20_000);
  const timeout = page.getByText(/Review queue timed out/);
  await expect(timeout).toBeVisible();
  await refresh.click();
  await expect(timeout).toHaveCount(0);
  await expect.poll(() => calls).toBe(2);
  await pendingRetry.fulfill({ json: { items: [{
    research_run_id: "fixture-queue", status: "ready_for_review",
    video_url: "/fixture.mp4", title: "Previously loaded review",
  }] } });
  const previous = page.getByText("Previously loaded review", { exact: true }).first();
  await expect(previous).toBeVisible();
  await refresh.click();
  await expect.poll(() => calls).toBe(3);
  await refresh.click();
  await refresh.click();
  await expect(refresh).toBeEnabled();
  expect(calls).toBe(3);
  await page.clock.fastForward(20_000);
  const malformed = page.getByText(/Invalid review queue response/);
  await expect(malformed).toBeVisible();
  expect(calls).toBe(4);
  await expect(previous).toBeVisible();
  await refresh.click();
  await expect.poll(() => calls).toBe(5);
  await expect(refresh).toBeEnabled();
  await expect(malformed).toBeVisible();
  await refresh.click();
  await expect(page.getByText(/Review queue unavailable/)).toBeVisible();
  await expect(previous).toBeVisible();
  await refresh.click();
  await expect(page.getByText("Invalid owner code.")).toBeVisible();
  await expect(page.getByText("Owner video control")).toHaveCount(0);
  expect(calls).toBe(7);
});

test("session expiry cancels an outstanding queue read and ignores its late response", async ({ page }) => {
  let dashboards = 0;
  await page.route("**/api/owner/**", async (route) => {
    if (new URL(route.request().url()).pathname === "/api/owner/dashboard") {
      dashboards++;
      if (dashboards === 2) return route.fulfill({ status: 401, json: {} });
      return route.fulfill({ json: { epnClicks: [], notifications: [] } });
    }
    return route.fulfill({ json: { items: [] } });
  });
  await page.goto("/owner-dashboard");
  await page.getByRole("button", { name: "Reject optional analytics" }).click();
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = (url, options) => {
      if (String(url).startsWith("/api/owner/review-queue") && !window.releaseQueue) {
        window.queueSignal = options.signal;
        // Simulate a transport that settles even after cancellation.
        return new Promise((resolve) => {
          window.releaseQueue = () => resolve(new Response("", { status: 401 }));
        });
      }
      return original(url, options);
    };
  });
  const signIn = async () => {
    await page.getByLabel("Owner access code").fill("fixture");
    await page.getByRole("button", { name: "Open dashboard", exact: true }).click();
    await expect(page.getByText("Owner video control")).toBeVisible();
  };
  await signIn();
  await page.getByRole("button", { name: "Refresh now", exact: true }).click();
  await expect(page.getByText("Invalid owner code.")).toBeVisible();
  expect(await page.evaluate(() => window.queueSignal.aborted)).toBe(true);
  await signIn();
  await page.evaluate(async () => {
    window.releaseQueue();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await expect(page.getByText("Owner video control")).toBeVisible();
});
