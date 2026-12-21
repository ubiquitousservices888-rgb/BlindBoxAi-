#!/usr/bin/env node

import assert from "node:assert/strict";
import { verifyMacaronAffiliateDestinations } from "./qa-macaron-affiliate.mjs";

const origin = "https://blindboxai.com";
const expectedRevision = String(process.env.GITHUB_SHA || "").trim();
const maxAttempts = 16;

async function get(path) {
  const response = await fetch(`${origin}${path}`, {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: { "user-agent": "BlindBoxAI-read-only-QA/1.0" },
  });
  assert.equal(response.status, 200, `${path}: expected HTTP 200, got ${response.status}`);
  return response;
}

async function verify() {
  const health = await get("/api/health");
  assert.match(health.headers.get("cache-control") || "", /no-store/);
  const body = await health.json();
  assert.equal(body.app, "blindboxai");
  assert.equal(body.status, "ok");
  if (!/^[0-9a-f]{40}$/.test(body.revision || "")) {
    throw new Error("Production revision is unavailable; deployment cannot be verified");
  }
  if (!/^[0-9a-f]{40}$/.test(expectedRevision)) {
    throw new Error("Checked-out main revision is unavailable");
  }
  if (body.revision !== expectedRevision) {
    throw new Error("Production revision does not match the checked-out main commit");
  }
  const page = await get("/series/labubu-the-monsters-have-a-seat");
  const html = await page.text();
  assert.match(html, /BlindBoxAI/);
  assert.match(html, /As an eBay Partner, BlindBoxAI may earn a commission/);
}

let lastError;
let success = false;
for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
  try {
    await verify();
    success = true;
    break;
  } catch (error) {
    lastError = error;
    if (attempt < maxAttempts) await new Promise((resolve) => setTimeout(resolve, 20000));
  }
}
if (!success) {
  console.error(`QA_DEPLOYMENT_SMOKE: FAIL after ${maxAttempts} attempts`);
  console.error(lastError instanceof Error ? lastError.message : "Unknown smoke error");
  process.exitCode = 1;
} else {
  // Run only once after the revision matches, not on every deployment retry.
  try {
    const macaron = await get("/series/labubu-the-monsters-exciting-macaron");
    const html = await macaron.text();
    assert.match(html, /As an eBay Partner, BlindBoxAI may earn a commission/);
    const result = await verifyMacaronAffiliateDestinations(html);
    console.log("QA_MACARON_SOLD_REDIRECTS: " + result.verified + "/7 HEAD destinations; " + result.retiredRejected + " retired identity denied");
    console.log("QA_MACARON_SCOPE: no merchant request, no click, inventory and revenue unverified");
    console.log("QA_DEPLOYMENT_SMOKE: PASS");
    console.log("QA_APP_BOUNDARY: blindboxai");
    console.log("QA_PRODUCTION_REVISION: MATCH");
    console.log("QA_JOURNEY: series page and disclosure readable; no click, queue mutation, or publish");
  } catch {
    // Do not print potentially sensitive response headers or URL parameters.
    console.error("QA_DEPLOYMENT_SMOKE: FAIL (Macaron read-only affiliate verification)");
    process.exitCode = 1;
  }
}
