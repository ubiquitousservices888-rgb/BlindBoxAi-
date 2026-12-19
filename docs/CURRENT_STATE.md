# BlindBoxAI Current State

## Reseller Pro code deployed; paid checkout remains disabled

The Pro implementation is the single subscription path:
`/pro/account` → owner-identity-checked `/api/pro/checkout` → hosted Stripe
Checkout → signed `/api/pro/webhook` → private `pro_*` ledger and current-provider
entitlement checks → saved scenarios/CSV and customer portal cancellation. It
reuses the existing live BlindBoxAI Pro USD $9.99/month price and the current
Supabase/Vercel infrastructure. The free waitlist and calculator remain independent.

This supersedes the missing-implementation diagnosis in test-only draft PR #298
at source level only; its four safety tests are included in this change. The
older `$9/month` alpha pricing hypothesis is superseded by the observed existing
Stripe catalog price. No other project's products, webhooks or billing settings
are changed. `docs/reseller-pro-stripe.md` is the specialist authority for this
path and records the remaining credentials, account email, tax review and exact
launch switches. On November 16 the owner explicitly chose live preparation,
superseding the earlier request to connect a sandbox for this release. This does
not establish paid fulfillment or revenue.

November 16 preparation snapshot: Vercel production deployment
`dpl_4ad77FgUoLjZDgjQcVXN2Y1tSRVJ` serves tested revision
`3e55a785a20271eca1aa2adb3412f0490abc468f`; the public health endpoint returned
HTTP 200 with that exact revision. The additive Pro migration is applied as
`20261116042308`, with RLS and server-only table/function privileges verified.
One live Pro portal and one Pro webhook were created; the webhook is disabled
pending launch readiness. Its signing secret is stored as a sensitive production
variable, never in source. Existing receivers, prices and infrastructure remain.
`PRO_PAYMENTS_ENABLED=false` and `PRO_AUTH_EMAIL_READY=false`. The restricted
server Stripe key, actual account-email delivery, tax treatment and legacy
receiver ownership/filter checks still block accepting payments. New environment
settings require a later deployment before runtime use. No customer, subscription,
paid event, sandbox charge or revenue is verified by this snapshot. All existing
affiliate and publishing priorities/gates still apply.

**Purpose:** prevent state/documentation divergence by giving humans and agents one canonical orientation point.

**Last reconciled:** 2026-11-15 (video-receipt diagnostic section only; older system sections retain their stated historical baselines)

**Reconciliation note:** the October 13 baseline below is historical for EPN report validation and public platform verification. Current code requires versioned, attributed report evidence and exact public player metadata before recording a new platform URL. Source changes do not establish production deployment, historical URL reconciliation, video byte identity, or affiliate conversions.
**Functional baseline inspected:** `main` at `561d260089b5b3aa63f11f22d1634c135ac053ed`, after merged PR #297. This baseline has consent-gated Vercel event tracking and first-party aggregate telemetry; the PostHog appraisal funnel below is the proposed addition in this change. Production deployment and real PostHog traffic remain **UNVERIFIED** until the change is reviewed, deployed with its production settings, and receives real consented visits. No live platform post or affiliate commission is verified by this fact.

This file is an orientation map, not evidence. If this document conflicts with code, workflow definitions, raw command output, or observable production behavior, the latter wins and this file must be updated in the same change that resolves the conflict.

## Governance authority

[`AGENTS.md`](../AGENTS.md) is the single canonical source for the evidence hierarchy, state vocabulary, and protected-action rules. This file only maps current repository topology.

Do not use an old branch as evidence of current behavior.

## QA and deployment verification

`docs/qa-protocol.md` describes isolated module tests, disposable HTTP service integration tests, an isolated browser journey, application boundaries, and daily deployment verification. `.github/workflows/release-gate.yml` runs those layers on PRs and `main`, and daily without any scheduled publishing. Vercel Git integration deploys reviewed `main`; the post-gate smoke checks the exact production revision through `/api/health`. This QA path does not resolve issue #234's unverified video content or authorize a live post.

## Canonical owner-reviewed video path

Merged PR #344 (e5a1a34) contains the source cutover to native Buffer. The production
change remains pending separate authorization, deployment and verification.
The dashboard requests a YouTube or TikTok draft using an exact review run.
The server loads signed clearance, current queue identity and the canonical
tracked caption, verifies the media and destination, and acquires a durable
claim before creating an unscheduled Buffer draft. The owner reviews and
releases each destination in Buffer. Drafts and reconciliation requests carry
no public playback or publication credit.

Read [the native Buffer cutover runbook](native-buffer-ledger-migration.md)
for the fail-closed activation gates. The following legacy inventory records
the pre-cutover production topology and retained historical evidence.

The pre-cutover Supabase review-queue publisher on production main was configured through

`.github/workflows/publish-approved-reviews.yml`

Legacy publisher configuration and receipt safeguards:

- trigger: `workflow_dispatch` only;
- default mode: `dry_run: true`;
- production video channels are pinned exactly to `youtube,tiktok`; LinkedIn is a separate add-on in `ADDON_VIDEO_CHANNELS`, sent only by an exact `publish_channel: linkedin` dispatch, and never part of the pinned primary set;
- X/Twitter is parked for this canonical review-queue publisher; merged PR #227 removed it from the completion target;
- a run requires an explicit `publish_channel`; owner recovery can target one exact channel, while Blue launch uses `all` to serialize YouTube and TikTok;
- a run can target one exact approved row with `research_run_id`; every live run requires this exact selector;
- owner Blue approval passes the exact reviewed video's explicit YouTube Made-for-Kids audience choice before dispatch;
- the workflow calls `scripts/publish-approved-review-queue.mjs`;
- dry runs read the approved row, probe the public MP4, and inspect the active Buffer destination without creating a Buffer post;
- YouTube video media must independently probe as no longer than three minutes and square or 9:16 portrait;
- the Buffer YouTube channel's `serviceId` must equal `UCwaUc4e4iv2Q4P1nxlVrTvw`, the channel currently authorized in vidIQ;
- owner-approved Buffer `shareNow` publication may use that exact channel while its scheduling queue is paused; locked or disconnected destinations still fail closed;
- invalid public titles can be deterministically repaired while holding the exact publishing lease; unverified claims, inaccessible MP4, incompatible Shorts, wrong Buffer destinations, duplicate posts and affiliate errors must still block publishing;
- Buffer credentials are referenced by name only and must never be printed.
- Public receipt verification uses Buffer's exact `post(input: { id })` query without a historical date cutoff, rechecks the expected channel ID and single exact approved source MP4, and retries delayed `sent` permalinks within a five-minute deadline. Known YouTube and TikTok permalink variants normalize locally before a credentialless HTTP probe; redirects and unavailable player metadata still fail closed.
- The canonical queue runner checkpoints accepted Buffer IDs with the owner-gated, lease-fenced `record_submission` action before waiting for public proof. This does not populate `public_urls` or mark a channel published. A subsequent run uses that ID directly and cannot create a replacement while reconciling it. `record_channel` rejects conflicting submission IDs and still requires independent public proof in the runner.
- `probePublicPostHttp` requires an unauthenticated HTTP 200 HTML response plus the exact YouTube/TikTok media ID and available player metadata; private, missing, consent, challenge, redirect, oversized and stalled responses fail closed before `record_channel`. Markup changes require reconciliation, never automatic republishing. This establishes public metadata availability, not byte identity or completed playback.

Before the native Buffer source cutover, this was the canonical workflow for an owner-reviewed queue item. Merged PR #256 implements Blue as owner-authenticated approval plus exact-run dispatch for YouTube and TikTok. The existing `social-production` environment gate remains, with automatic approval scoped to the run initiated by that Blue action. Buffer identity, exact content, the owner's audience decision, affiliate attribution and public provider URLs must still be verified. **No public video publication or affiliate revenue is established by this code merge.** The longer-term immutable manifest and daily publication cap are not implemented.

`docs/public-video-url-receipts.md` describes the read-only historical reconciliation diagnostic. Its exact-ID snapshot does not establish publication: the October 25 database audit found ten historical rows labelled published with empty `public_urls`, including three without provider post IDs. The diagnostic cannot publish, backfill a database, or guess a URL. Historical availability and attribution remain **UNVERIFIED** until actual provider and public metadata evidence passes. The September planning attachment is historical; it does not alter the historical Blue per-video model or establish an implemented daily cap.

The October 26 inventory recovered the six missing provider IDs from `published_collectible_videos` using exact research-run and approved-source equality. Diagnostic `40327425667` verified all twenty exact provider IDs and campaign/disclosure checks. Historical SHA-256 comparisons use an approved review-storage reference: the exact project Supabase host/prefix or a public Vercel Blob subdomain under `/media/review/`, with an MP4 path. Only the provider-copy side also permits the exact `buffer-updates-media-backfill-bucket.s3.amazonaws.com` host observed in those authenticated receipts. Unequal bytes remain unverified; a provider candidate or similar transcode is insufficient. Production ID/URL backfills still require separately retained before/after evidence and guarded idempotent writes.

The owner-authorized ID-only repair at `2026-10-26T13:08:01.697554Z` restored those six IDs to the three queue rows. The readback found all ten historical queue rows carrying both IDs with exact ledger/source equality; public URLs remained empty. Raw before/SQL and after/readback evidence is retained in issue #290 comments `6416761531` and `6416892535`. No post was created or republished. URL recovery remains separately gated on source and public-availability evidence.

**November 15 historical receipt diagnostic:** At the time of writing, PR #357 proposes the split job and redacted output. Runtime behavior remains UNVERIFIED until merge and an observed run recorded in #343. A read-only Supabase snapshot shows five additional `publishing` review rows, each with an exact stored YouTube Buffer post ID but no `public_urls`. The snapshot in `data/stuck-review-video-receipts-20261115.json` pins only those five identities; `scripts/reconcile-stuck-video-receipts.mjs` reuses the existing read-only provider/source/public-proof inspection and keeps candidate URLs in memory without status changes. The separate historical playback job in `buffer-organization-diagnostic.yml` runs this bounded check even if the first historical check finishes nonzero. Neither diagnostic creates posts, retries publication, mutates queue rows, or imports revenue. A source match or HTTP 200 still does not prove YouTube playback. Snapshot freshness and exact provider receipts must be rechecked before any separate owner-approved repair. Organization access and historical playback have separate job results. Both receipt checks fail closed when proof is missing.

## Specialist video paths before the native Buffer cutover

### Manual reviewed upload

`.github/workflows/manual-reviewed-video.yml`

Before cutover, this validated one exact uploaded MP4, waited at the `social-production` environment, then published the exact owner-reviewed upload. The publish job is retired in PR #344. A live YouTube run requires the owner to choose `youtube_audience` explicitly; the default `unreviewed` value fails closed. Its `VIDEO_CHANNELS` value is configurable through the repository variable with an exact fallback of `youtube,tiktok`; that configurability is local to this workflow and does not redefine the canonical review-queue publisher.

### Hair Salon verified one-approval upload

`.github/workflows/hair-salon-owner-approval.yml`

This was a specialist path for the reviewed Hair Salon MP4. Both jobs are retired in PR #344. It starts only from a push to `main` that changes this workflow; there is no caller-selectable `workflow_dispatch`. Both jobs fail closed unless `github.ref` is `refs/heads/main`, both check out the immutable triggering SHA, and GitHub OIDC is used instead of a storage secret. The exact GitHub release asset is re-verified by byte size, SHA-256, duration, and 720×1280 dimensions, then the production `/api/owner/stage-render` handoff copies it into the canonical Supabase `blindboxai-review-videos/media/review/` namespace and stages that exact Supabase URL into `review_video_queue` as `READY_FOR_REVIEW`. The canonical Supabase bytes are re-hashed before review and again after Blue approval. This Hair Salon workflow does not use `BLOB_READ_WRITE_TOKEN`, `@vercel/blob`, or the direct reviewed-upload publisher. After the protected `social-production` approval, it approves the exact queue row and calls `scripts/publish-approved-review-queue.mjs` separately for YouTube and TikTok with `not_made_for_kids`, requiring verified public platform URLs before completion.

### Verified-product render pipeline

`.github/workflows/autonomous-video.yml`

This is a separate render → review → owner-approval → Buffer path for `data/verified-video-products.json`. **Paid rendering is PAUSED by the owner as of 2026-11-14:** the render jobs in both `autonomous-video.yml` and `gemini-video-stage.yml` have an unconditional false condition. Gemini fallback commands and Gemini credentials were removed from both workflows, and the legacy `video:gemini-stage` CLI exits before any provider or upload operation, even if old opt-in variables are set. In `autonomous-video.yml`, the separate `validate` job can still run; in `gemini-video-stage.yml`, the paused `render` job is the only job, so no validation runs. Neither workflow can produce a new video while paused, and the autonomous publisher cannot satisfy its successful-render dependency. The approval plus max-dollar spending control is NOT IMPLEMENTED; disabling rendering is the current mitigation, not completion of that control. Re-enabling requires the owner's explicit approval of the exact action and maximum amount, plus verified enforcement before the provider call. The specialist `VIDEO_CHANNELS` fallback remains `youtube,tiktok`; the canonical Supabase review-queue publisher above is unchanged.

## Social / affiliate specialist paths

The repository also contains specialist social pipelines. They must not be used to infer the channel set or approval model of the canonical review-video publisher.

- `.github/workflows/daily-blindbox-product.yml` — validation-only; publishing is paused.
- `.github/workflows/labubu-buffer.yml` — validation-only; scheduling/publishing is paused.
- `docs/daily-product-pipeline.md` — documentation for the daily affiliate/social path.
- `docs/labubu-buffer-automation.md` — specialist Labubu/Buffer documentation.
- `docs/autonomous-video-pipeline.md` — documentation for the separate verified-product render path.

A subsystem document is authoritative only for that subsystem.

### Native and historical social-channel decisions

- **Review-queue video:** YouTube and TikTok are the native draft destinations. Owners release drafts separately in Buffer. X/Twitter is parked by merged PR #227.
- **LinkedIn (review-queue add-on only):** historically, the retired path could send an approved review video to LinkedIn with an exact `publish_channel: linkedin` dispatch, only after the same video is verified live on YouTube or TikTok. LinkedIn post pages cannot be read without a signed-in session, so a LinkedIn post is proven by Buffer's own sent receipt for the exact caption, the exact video and a LinkedIn post permalink, not by a public page check. LinkedIn never decides whether a row counts as published.
- **LinkedIn (daily-product pipeline):** not an active production target. LinkedIn-capable daily-product code remains in the repository, but the daily workflow is validation-only with publishing paused.
- Other specialist pipelines may contain additional service support. That capability must not be read as an active production target unless the owning workflow is enabled and its current configuration proves it.

## Review-video upload paths

- **Canonical phone uploader:** `/media-upload` requests a signed Supabase Storage upload ticket through `/api/media/free-upload-ticket`, uploads under `media/review/*.mp4`, then stages the resulting HTTPS URL through `/api/owner/stage-review` into the Supabase review queue. See [`free-video-storage.md`](./free-video-storage.md).
- **Owner draft handoff in PR #344.** Open `/owner-dashboard`, watch the staged MP4, then request a draft for each eligible destination. The server verifies signed rights, labels, audience and the tracked caption. Use the draft ID to reconcile in Buffer and release there after owner review. The old Blue action is retired in the cutover source.
- **Legacy Vercel Blob compatibility path:** `/api/media/review-upload` still uses Vercel Blob. The historical `lib/owner-review-staging.mjs` helper targeted `manual-reviewed-video.yml`. Files intended for native handoff go through canonical Supabase review storage.
- These paths are distinct. Do not infer the storage host or approval semantics of one from the other.

## Consent-gated traffic and appraisal analytics

`lib/posthog-client.mjs` is the proposed PostHog browser integration for product analytics. It initializes only after a visitor accepts optional analytics, persists the consent state, and opts out and resets the anonymous identifier when consent is revoked. If PostHog has not initialized in the current page, revocation clears its known persisted identity locally without loading the SDK. `autocapture`, pageleave capture, session recording, surveys, and person profiles are disabled. A before-send filter removes URL query strings, referrer paths, raw search terms, and UTM term/initial/entry values; retained source, medium, campaign, and content labels are normalized before PostHog events leave the browser.

The event path is:

- `CoreAnalytics`: `$pageview`, `landing_session_source`, and `commerce_intent_click` with normalized campaign and source labels;
- `/ask`: `agent_question_started` and `agent_question_failed` carry only the lookup mode and failure class; successful `agent_question` events carry result counts and evidence freshness, never question text or price values;
- audience research: `audience_value_research` with booleans for raw/graded fields, never entered amounts;
- `/pro`: `waitlist_signup` only after a successful, nonduplicate signup, without the submitted email.

Production configuration uses `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` and `NEXT_PUBLIC_POSTHOG_HOST` on the Vercel `blindboxai` project. With no consent or no valid project configuration, PostHog capture stays off. The current PostHog project setting does not anonymize IP addresses, so the privacy notice discloses that connection and browser metadata may be processed after consent. This integration does not backfill past visits, create synthetic traffic, or treat marketplace intent clicks as revenue. Real appraisal demand, acquisition sources, and revenue attribution can only be read after the reviewed production deployment receives actual visits and provider-confirmed conversion data is joined separately.

`docs/qa-protocol.md` remains the authority for the isolated unit, service-integration, browser, and production-smoke checks. PR CI must pass before this proposed event path is treated as production code.

## Collector research and daily checks

`docs/mr-know-it-all.md` is CANONICAL for the deterministic `/ask` question
interface, existing scheduled research, and the new credentialless
question-specific source-discovery fallback. The earlier paid public AI / Blob
schedule description in that subsystem document has been superseded.

`.github/workflows/daily-research-check.yml` adds a daily read-only page/revision,
affiliate URL, and documented sale-date freshness report. It never submits
customer questions, visits tracked affiliate redirects, writes production data,
refreshes prices by assertion, or reaches publishing. Existing category research
and queued completed-sale retrieval retain their own workflows.

Question-specific discovery is explicitly unverified research-lead retrieval,
with publication and retrieval dates. It cannot promote a news finding into a
verified price. Its cache/budget is per server instance, not a global quota.
Production storage, actual successful schedules, and deployment of this
addition remain **UNVERIFIED** until live evidence is captured.

## Owner-only eBay OAuth research

Merged PR #168 added the owner-only eBay User OAuth research path now present on `main`.

Current code topology:

- owner control page: `/owner-dashboard/ebay`;
- connect/status/disconnect API: `/api/owner/ebay-connect`;
- OAuth callback: `/api/owner/ebay-callback`;
- read-only seller verification: `/api/owner/ebay-verify`;
- OAuth/storage implementation: `lib/owner-ebay-oauth.mjs`;
- requested seller scopes are read-only fulfillment, inventory, and analytics scopes;
- stored refresh tokens are encrypted before service-role-only Supabase persistence;
- public Browse/EPN market research and affiliate routing remain separate from this owner connection.

Configuration names include `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_REDIRECT_URI`, `OWNER_INTEGRATION_ENCRYPTION_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY`. Never document or print their values.

Code presence on `main` is verified. Whether the production owner account is currently configured, connected, and successfully refreshing seller data is **UNVERIFIED** by this document and must be checked through the owner-gated status/verify path without exposing credentials.

## Branch inventory

For the dated branch-cleanup snapshot and its reproduction commands, see [`BRANCH_INVENTORY.md`](./BRANCH_INVENTORY.md).

Deletion candidates are not deletion authorization. Re-run the safety gate immediately before any destructive cleanup.

## Branch rule

The repository has substantial historical branch accumulation. Therefore:

- `main` is the only default source for current behavior.
- An **open PR** represents proposed work, not production state.
- A closed or unmerged branch is historical unless raw evidence proves otherwise.
- Do not merge, resurrect, or delete historical branches merely because their names sound current.
- Branch deletion is destructive and requires an explicit cleanup review.

## Documentation-status rule

Every document that describes a runnable pipeline should state whether it is:

- **CANONICAL** — the current primary path for the named capability;
- **ACTIVE SPECIALIST** — current but scoped to one subsystem;
- **LEGACY / REFERENCE** — retained for history or a non-primary path.

If a protected path changes, update this file in the same PR.

## Required familiarization before writes

Before modifying a resumed or unfamiliar project:

1. read `AGENTS.md`;
2. read this file;
3. inspect current `main` and relevant open PRs;
4. trace the actual protected execution path;
5. classify claims as verified or unverified;
6. identify superseded documentation;
7. only then change code or docs.

## State vocabulary

Use the exact canonical vocabulary defined in [`AGENTS.md`](../AGENTS.md). Do not redefine it in this file.

## Drift check

Run:

```bash
npm run docs:state-test
npm run docs:state-check
```

The negative tests prove the guard rejects channel drift, extra workflow triggers, duplicated canonical vocabulary, and missing required documentation files. The state check is deterministic and local; neither command uses credentials or makes network calls.

Routine research freshness: supported official retail facts refresh automatically in the existing twice-daily public research workflow, without owner prompts. Exact POP MART product 7890 is extracted from its official US collection; retrieval time never substitutes for a sale date. Failed or ambiguous retrievals retain prior stored dated evidence. This changes no publishing or spending gate.

## EPN daily reconciliation topology (PR #305 — review-only)

The separate PR #305 proposes the mobile-owner read-only check under `/owner-dashboard/revenue` and guarded `GET /api/cron/epn-sync`, using `lib/epn-live-sync.mjs` and a private replaceable Blob snapshot. `vercel.json` schedules a once-daily invocation, but `EPN_AUTO_SYNC_ENABLED=true` and a private `CRON_SECRET` are additionally required; both must remain unconfigured until provider access, currency and owner review are confirmed. A successful code check is not a live report. The existing immutable conversion-evidence ledger is intentionally untouched; historical reversals, payout and lifetime revenue are not reconciled. See `docs/epn-live-reconciliation.md`.

## EPN official reporting reader (proposed read-only addition)

The isolated official EPN TDR reader is implemented at `lib/epn-tdr-api.mjs`, with private owner-authenticated `GET /api/owner/epn-tdr` and manual `.github/workflows/epn-tdr-readonly.yml` diagnostics. They are read-only and do not modify the existing CSV-import evidence ledger or bypass the EPN status/Custom ID checks. The EPN SID/token must be configured separately from eBay Buy OAuth; `EPN_REPORTING_CURRENCY=USD` is an explicit gate. At source stage, provider access, production deployment, verified commissions and any historical reversal reconciliation are UNVERIFIED until raw live provider evidence exists. See `docs/affiliate-revenue-dashboard.md` for exact authorization, data handling and restrictions.

## Read-only release-gate failure triage (proposal)

The proposed `.github/workflows/ci-failure-investigation.yml` and `scripts/ci-failure-investigator.mjs` classify failed release-gate job and step metadata using trusted `main` and read-only GitHub permissions. They produce a bounded Actions Step Summary without model calls, raw logs, repository writes, production changes or publishing. The separate `.github/workflows/ci-failure-doctor.md` is a non-runnable design note with no agentic workflow frontmatter or tool access. Activation requires a new reviewed implementation and explicit inference-spend authorization. Runtime behavior remains UNVERIFIED until merge and observation against an actual failed release run. See `docs/qa-protocol.md`.
