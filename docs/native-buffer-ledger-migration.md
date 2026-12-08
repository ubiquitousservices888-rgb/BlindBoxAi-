# Governed native Buffer ledger migration — PREPARED, NOT APPLIED

Authority: issue #343; PR #344 remains a draft. This is an additive schema candidate, not a production cutover or authorization to publish.

## Canonical SQL and evidence

The governed migration is `supabase/migrations/20261204040459_buffer_native_draft_claims.sql`, materialized from the reviewed fixture `tests/fixtures/buffer-native-draft-ledger.sql` (Git blob `e5bcde83133b2f194afc415f6b56343002a5a476`). GitHub Actions run 47263842160 used Supabase CLI 2.117.0 to generate the filename and verified SQL SHA-256 `2f472a9ee9603916691da8dc262565f84b15aecd952a4891223c837f3f85e86c`. The hashes above identify the original candidate materialized in that run. The subsequent receipt-checkpoint repair updates both unapplied SQL copies together: Git blob `f5e7c628420db880dfab3c65d7db07d676cc13c1`, SHA-256 `6eef7ea6e6d554fd31bab178afe6fab0d8ad17b2684f087094444e3fc8a894ec`. Both disposable database tests execute the migration itself; PGlite also asserts byte equality with the reviewed fixture. Do not edit either copy independently. The new table was absent in the read-only production inventory on December 3, 2026. Recheck before any deployment.

The schema has a unique content/destination claim key, globally unique provider receipt when present, immutable identity and receipt, confirmation requiring an already observed receipt (a combined receipt-and-confirmation update is rejected), RLS, no client privileges, and column-scoped server INSERT/UPDATE grants. It does not alter existing tables, historic receipts, or billing. Do not add anon/authenticated access or grant DELETE.

## Materialization evidence and remaining local verification

1. CLI filename generation and fixture comparison passed in the isolated PR preflight; the generated file is now committed, and the temporary generation step is removed.
2. Read-only production migration history confirmed the generated version was unused. Recheck immediately before any authorized deployment; never use a hosted database as a scratch environment.
3. Apply the generated migration to a disposable local database only. Inspect grants, RLS, constraints and trigger; run local advisors and migration list; run `node --test scripts/buffer-draft-ledger.test.mjs scripts/buffer-draft-ledger-db.test.mjs` and `npm run qa:postgres`. Include independent-connection contention, client SELECT/INSERT/UPDATE/DELETE denials, server immutable-column and delete denials, no confirmation without receipt or with receipt and confirmation set in one update, duplicate receipt denial, valid observe/confirm, and no changes after invalid requests.
4. Obtain fresh exact-head CI and independent review of the committed migration and equality regression. Never activate the writer until trusted queue/media/rights/disclosure evidence, native account capability, and no competing legacy dispatch are independently verified.

## Production deployment gate

Only after reviewed migration, current project/schema preflight, approved deployment and recovery plan: apply once to the dedicated BlindBoxAI project using the established migration mechanism. Record exact migration version and deployment evidence. Check table RLS, schema grants, trigger and constraints by read-only queries; confirm service role can access the intended REST table without granting any client role access. Do not insert test rows in production or invoke Buffer during schema verification. Keep publication disabled until all integration and owner/native review gates pass.

If the migration fails, stop and reconcile; do not blindly retry or change privileges to make it pass. Once any real claim exists, preserve the table and receipt history. Rollback is disabling the new writer and reconciling observed provider IDs, not dropping the table, resetting claims, or resurrecting Blue dispatch.

## Current limitations

The hosted CLI generation workaround succeeded. The timestamped migration is committed but has not been applied to production. Fresh exact-head release-gate tests (`npm run qa:unit` and `npm run qa:postgres`, which uses a private disposable PostgreSQL cluster on the CI runner), local disposable Supabase advisors and independent review remain required before deployment. Do not run tests against a hosted project or production; if local advisors cannot run, mark them unverified and retain the deployment gate. This document does not claim that production is migrated or integrated.

## December 8 combined migration candidate

The original CLI-generated version is still unused in production (read-only preflight: no claim, review-decision or clearance table, no dedicated writer roles, and no migration-history row). This candidate appends the reviewed evidence-store fixture verbatim to the existing unapplied ledger migration, with one newline separator. It supersedes the ledger-only byte equality assertion and the historical hashes above for the combined candidate; the two individual fixtures are unchanged. Both disposable PostgreSQL suites now execute the actual combined migration. The PGlite test checks byte equality with both fixtures. Fresh exact-head CI, independent review and production-specific privilege/advisor preflight are required. Dedicated writer roles remain NOLOGIN; no runtime signer credentials or publisher are activated by this candidate. Production deployment and all publication remain unverified and disabled for the candidate.
