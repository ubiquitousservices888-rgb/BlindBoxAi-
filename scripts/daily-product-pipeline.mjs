import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DISCLOSURE,
  assertArtifactIsSecretFree,
  buildSeriesIdentity,
  candidatePreview,
  createCandidate,
  markFailedIfStaged,
  markStaged,
  saveGithubState,
  selectNextProduct,
  validateCandidateHash,
  validatePublishableText,
  verifyLiveUrl,
} from "../lib/daily-product-pipeline.mjs";
import { evaluateAffiliateEligibility } from "../lib/market-eligibility.mjs";
import {
  assertCandidateCtas,
  hardenCandidateForPublishing,
  loadGithubStatePaginated,
} from "../lib/daily-product-publish-safety.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERIES_DIR = path.join(ROOT, "data", "series");
const OUTPUT_DIR = path.join(ROOT, "output", "daily-product");
const CANDIDATE_FILE = path.join(OUTPUT_DIR, "candidate.json");
const PREVIEW_FILE = path.join(OUTPUT_DIR, "preview.md");
const command = process.argv[2] ?? "stage";
const env = process.env;
const repo = env.GITHUB_REPOSITORY;
const githubToken = env.GITHUB_TOKEN;
const runId = env.GITHUB_RUN_ID ?? `local-${Date.now()}`;
const sourceCommit = env.GITHUB_SHA ?? null;
const siteUrl = env.BLINDBOXAI_SITE_URL ?? "https://www.blindboxai.com";

function loadSeries() {
  return fs.readdirSync(SERIES_DIR)
    .filter((name) => name.endsWith(".json") && !name.startsWith("_"))
    .map((name) => {
      try { return JSON.parse(fs.readFileSync(path.join(SERIES_DIR, name), "utf8")); }
      catch (error) { return { __invalidFile: name, __error: error.message }; }
    });
}
function writeOutput(name, value) {
  if (!env.GITHUB_OUTPUT) return;
  fs.appendFileSync(env.GITHUB_OUTPUT, `${name}=${String(value).replaceAll("\n", "%0A")}\n`);
}
function writeSummary(markdown) {
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  else console.log(markdown);
}
function readCandidate() {
  const candidate = JSON.parse(fs.readFileSync(CANDIDATE_FILE, "utf8"));
  validateCandidateHash(candidate);
  assertArtifactIsSecretFree(candidate);
  assertCandidateCtas(candidate);
  for (const caption of Object.values(candidate.captions ?? {})) validatePublishableText(caption);
  return candidate;
}
function stagedAwaitingApproval(state) {
  return Object.entries(state.products ?? {}).find(([, value]) => value?.status === "STAGED");
}

async function stage() {
  if (!repo || !githubToken) throw new Error("Stage requires GITHUB_REPOSITORY and GITHUB_TOKEN");
  const { state } = await loadGithubStatePaginated({ repo, token: githubToken });
  const staged = stagedAwaitingApproval(state);
  if (staged) {
    console.log(`WAITING_FOR_APPROVAL: ${staged[0]} (${staged[1].status})`);
    writeOutput("has_candidate", "false");
    writeOutput("reason", "waiting_for_existing_candidate");
    return;
  }
  const product = selectNextProduct(loadSeries(), state, { siteUrl });
  if (!product) {
    console.log("NO VERIFIED NEW PRODUCT AVAILABLE");
    writeOutput("has_candidate", "false");
    writeOutput("reason", "no_verified_new_product");
    return;
  }
  await verifyLiveUrl(product.ctaUrl);
  await verifyLiveUrl(product.graphicUrl, { requireImage: true });
  const candidate = hardenCandidateForPublishing(createCandidate(product, { runId, sourceCommit }));
  assertArtifactIsSecretFree(candidate);
  assertCandidateCtas(candidate);
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(CANDIDATE_FILE, JSON.stringify(candidate, null, 2) + "\n");
  fs.writeFileSync(PREVIEW_FILE, candidatePreview(candidate));
  writeOutput("has_candidate", "true");
  console.log(`STAGED_ARTIFACT_READY: ${candidate.productId}`);
}

async function markCandidateStaged() {
  if (!repo || !githubToken) throw new Error("mark-staged requires GITHUB_REPOSITORY and GITHUB_TOKEN");
  const candidate = readCandidate();
  const loaded = await loadGithubStatePaginated({ repo, token: githubToken });
  const nextState = markStaged(loaded.state, candidate);
  await saveGithubState({ repo, token: githubToken, issue: loaded.issue, state: nextState });
  console.log(`STAGED: ${candidate.productId}`);
  writeSummary(candidatePreview(candidate));
}

async function markFailed() {
  if (!repo || !githubToken) throw new Error("mark-failed requires GITHUB_REPOSITORY and GITHUB_TOKEN");
  const candidate = readCandidate();
  const loaded = await loadGithubStatePaginated({ repo, token: githubToken });
  const nextState = markFailedIfStaged(loaded.state, candidate, env.FAILURE_REASON ?? "publish job did not complete");
  await saveGithubState({ repo, token: githubToken, issue: loaded.issue, state: nextState });
  console.log(`FAILURE_STATE_RECORDED: ${candidate.productId}`);
}

async function preflight() {
  const candidate = readCandidate();
  await verifyLiveUrl(candidate.ctaUrl);
  await verifyLiveUrl(candidate.graphicUrl, { requireImage: true });
  if (!candidate.captions || !Object.keys(candidate.captions).length) throw new Error("Candidate has no captions");
  assertCandidateCtas(candidate);
  for (const text of Object.values(candidate.captions)) {
    validatePublishableText(text);
    if (!text.includes(DISCLOSURE)) throw new Error("Disclosure missing");
  }
  console.log(`PREFLIGHT_OK: ${candidate.productId}`);
  return candidate;
}
async function localValidate() {
  const failures = [];
  let eligible = 0;
  let researchOnly = 0;
  for (const series of loadSeries()) {
    const identity = series?.slug ?? series?.__invalidFile ?? "unknown-series";
    try {
      if (series?.__error) throw new Error(series.__error);
      buildSeriesIdentity(series, { siteUrl });
      const eligibility = evaluateAffiliateEligibility(series);
      if (!eligibility.eligible) {
        researchOnly++;
        continue;
      }
      const product = selectNextProduct([series], { products: {} }, { siteUrl });
      if (!product) throw new Error("affiliate-eligible series was not selectable");
      const candidate = hardenCandidateForPublishing(createCandidate(product, { runId: "validation", sourceCommit: sourceCommit ?? "local" }));
      assertArtifactIsSecretFree(candidate);
      assertCandidateCtas(candidate);
      eligible++;
    } catch (error) {
      failures.push(`${identity}: ${String(error.message ?? error)}`);
    }
  }
  if (failures.length) {
    throw new Error(`Daily product schema validation failed for ${failures.length} file(s):\n- ${failures.join("\n- ")}`);
  }
  if (!eligible) throw new Error("No affiliate-eligible blind-box collectible has verified positive-USD transaction evidence");
  console.log(`Daily product pipeline validation complete: ${eligible} affiliate-eligible series; ${researchOnly} research-only series.`);
}

if (command === "stage") await stage();
else if (command === "mark-staged") await markCandidateStaged();
else if (command === "mark-failed") await markFailed();
else if (command === "preflight") await preflight();
else if (command === "publish") throw new Error("Legacy Buffer image publishing retired");
else if (command === "validate") await localValidate();
else throw new Error(`Unknown daily-product command: ${command}`);
