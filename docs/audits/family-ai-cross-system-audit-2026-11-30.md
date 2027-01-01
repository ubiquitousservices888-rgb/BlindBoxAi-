# Cross-system integration and revenue-path audit — 2026-11-30

Status: **OPEN / evidence gathering**. This is an audit plan and initial verified findings, not a certification, live API test, release, or publishing approval.

## Verified initial findings
- Vercel project `blindboxai` already has a production-only, secret-visibility `GEMINI_API_KEY`. Its value was not decrypted or exposed. Duplicate creation was rejected. The presence of a variable is not proof of model authentication.
- `docs/gemini-38-migration-assessment.md` documents Gemini render disablement because a named owner approval and maximum-dollar enforcement were not implemented. Its recorded tests are mocks, not real API calls. Gemini text-review runtime is not established by the video-renderer code.
- `.github/workflows/gemini-video-stage.yml` and `.github/workflows/autonomous-video.yml` contain `ALLOW_GEMINI_VIDEO_RENDER: "false"`. Do not turn them on as a shortcut.
- `docs/CURRENT_STATE.md` identifies `.github/workflows/publish-approved-reviews.yml` as the canonical owner-reviewed video path, with dry-run default, exact row selection, YouTube/TikTok targeting, and public-receipt verification. The document includes historical sections and must not be treated as current runtime proof.
- Repository code search identifies separate upload, owner-approval, caption/disclosure, and receipt handling modules. Their interactions and current test outcomes remain unverified.

## Audit workstreams and acceptance criteria
1. **Inventory and ownership**: map each Gemini, GPT, REA and Family AI entry point, credentials by *name only*, runtime, queue, environment, provider, permissions and source-of-truth; identify duplicate and dead paths. Do not connect other projects.
2. **AI review**: create a separate server-side, read-only Gemini code-review adapter; unit-test with fake responses, invalid key, 401/403, 429, timeout, malformed JSON, model unavailable, redirect and no-leak logging. A real API call requires separately approved spending ceiling and enforcement; never infer zero cost.
3. **Video creation and review**: inspect one existing staged MP4 and its exact byte identity, rights record, audio, dimensions, duration, title, destination, platform labels, affiliate-versus-own-product classification, and owner review receipt. Do not create a duplicate upload.
4. **Publish gate**: require one explicit owner Blue approval for one exact video; refuse publish when required rights/disclosures/AI labels/audience settings or destination checks are absent; enforce idempotency across URLs using content identity; isolate live verifier from mocks.
5. **Receipts**: prove Buffer/provider submission, public YouTube and TikTok playback, canonical URLs and independent verifier results; classify partial or ambiguous outcomes as HOLD, not success. No automatic retry after uncertain writes.
6. **Revenue**: distinguish own Gumroad products from affiliate offers. Validate landing page, disclosure where required, CTA, attribution, provider-confirmed orders, payouts, and net profit. Views and clicks are not cash.
7. **Infrastructure**: check GitHub Actions permissions and protected environments, CI, independent review, Vercel deployment revision, secrets scope, Stripe/Pro disabled gates, Supabase RLS and owner control-room status. Avoid changes to billing, publishing or production without required approvals.

## Release criteria
- CI and isolated regression tests pass; independent review passes; exact deployed revision and production smoke are verified.
- One reviewed video successfully traverses the safe path, with independently verified platform receipt and no duplicate.
- Owner explicitly approves each protected publish/release; no spend or irreversible action without explicit approval.
- Publish a concise PASS / FAIL / UNKNOWN evidence matrix with source links, timestamps, blockers and owners.

## Immediate restrictions
No secrets in logs or commits. No unapproved API charges, production deployments, merges, social posts, payment activation or automatic video generation. Do not present proposed tests as executed or a staged video as published.
