import { expect, test } from "@playwright/test";

const SERIES_PATH = "/series/labubu-the-monsters-have-a-seat";
const CAMPAIGN = "qa-234-journey";

async function isolateExternalRequests(context) {
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1") return route.continue();
    return route.abort();
  });
}

test("social visit and consent preserve attribution while unreviewed figures have no outbound link", async ({ page, context }) => {
  await isolateExternalRequests(context);
  await page.goto(`${SERIES_PATH}?campaign=${CAMPAIGN}&source=youtube`);
  await expect(page.getByRole("heading", { name: /The Monsters: Have A Seat/ })).toBeVisible();

  const eventRequest = page.waitForRequest((request) => request.url().endsWith("/api/analytics/event") &&
    request.postDataJSON()?.event === "page_view");
  await page.getByRole("button", { name: "Accept optional analytics" }).click();
  const event = await eventRequest;
  expect(event.postDataJSON()).toMatchObject({ campaign: CAMPAIGN, source: "youtube" });
  expect((await event.response()).status()).toBe(202);

  await expect(page.getByRole("link", { name: /Shop active listings on eBay/ })).toHaveCount(0);
  await expect(page.getByText("Listing links unavailable until figure evidence is reviewed").first()).toBeVisible();
});

test("separate visitors do not share consent or campaign state", async ({ browser }) => {
  const first = await browser.newContext();
  const second = await browser.newContext();
  try {
    await isolateExternalRequests(first);
    await isolateExternalRequests(second);
    const one = await first.newPage();
    const two = await second.newPage();
    await one.goto(`${SERIES_PATH}?campaign=${CAMPAIGN}&source=youtube`);
    await two.goto(SERIES_PATH);
    await one.waitForFunction(() => sessionStorage.getItem("bbai_landing_source_v1") === "youtube");
    await one.getByRole("button", { name: "Accept optional analytics" }).click();
    await expect.poll(() => one.evaluate(() => JSON.parse(localStorage.getItem("blindboxai_consent_v2") || "null")?.analytics)).toBe(true);
    expect(await two.evaluate(() => sessionStorage.getItem("bbai_landing_source_v1"))).toBeNull();
    expect(await two.evaluate(() => localStorage.getItem("blindboxai_consent_v2"))).toBeNull();
    await expect(two.getByRole("link", { name: /Shop active listings on eBay/ })).toHaveCount(0);
    await expect(two.getByText("Listing links unavailable until figure evidence is reviewed").first()).toBeVisible();
  } finally {
    await first.close();
    await second.close();
  }
});
