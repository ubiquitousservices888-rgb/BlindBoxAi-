import { expect, test } from "@playwright/test";

test("mobile owner sign-in reads autofill and recovers after a stalled request", async ({ page }) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 390, height: 844 });
  let attempts = 0;
  await page.route("**/api/owner/**", async (route) => {
    const request = route.request();
    if (new URL(request.url()).pathname !== "/api/owner/dashboard") {
      return route.fulfill({ json: { items: [] } });
    }
    attempts++;
    expect(request.headers().authorization).toBe("Bearer disposable-fixture");
    expect(request.url()).not.toContain("disposable-fixture");
    if (attempts === 1) return route.fulfill({ status: 401, json: {} });
    if (attempts === 2) return; // Leave pending until the browser aborts it.
    return route.fulfill({ json: { epnClicks: [], notifications: [] } });
  });
  await page.goto("/owner-dashboard");
  const reject = page.getByRole("button", { name: "Reject optional analytics" });
  if (await reject.isVisible()) await reject.click();
  const submit = page.getByRole("button", { name: "Open dashboard", exact: true });
  await expect(submit).toBeEnabled();
  const field = page.getByLabel("Owner access code");
  await field.evaluate((input) => { input.value = "disposable-fixture"; });
  await submit.click();
  await expect(page.getByText("Invalid owner code.")).toBeVisible();
  await expect(page.getByText("Owner video control")).toHaveCount(0);
  await field.press("Enter");
  await expect(page.getByRole("button", { name: "Opening…" })).toBeDisabled();
  await expect(page.getByText(/Dashboard timed out/)).toBeVisible({ timeout: 25_000 });
  await submit.click();
  await expect(page.getByText("Owner video control")).toBeVisible();
  await expect(page.locator('a[href="/media-upload"]')).toHaveCount(0);
  expect(attempts).toBe(3);
});
