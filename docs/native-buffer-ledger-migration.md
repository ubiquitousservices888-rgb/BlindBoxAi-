# Governed native Buffer ledger migration — PREPARED, NOT APPLIED

Authority: issue #343; PR #344 remains a draft. This is an additive schema candidate, not a production cutover or authorization to publish.

## Canonical SQL and evidence

Use `tests/fixtures/buffer-native-draft-ledger.sql` unchanged as the migration body. Its reviewed blob is `e5bcde83133b2f194afc415f6b56343002a5a476`. The disposable PGlite test and independent-connection PostgreSQL test both execute this exact file. Do not fork or maintain a second SQL definition. The new table was absent in the read-only production inventory on December 3, 2026. Recheck before any deployment.

The schema has a unique content/destination claim key, globally unique non-null provider receipt, immutable identity and receipt, confirmation requiring a receipt, RLS, no client privileges, and column-scoped server INSERT/UPDATE grants. It does not alter existing tables, historic receipts, or billing. Do not add anon/authenticated access or grant DELETE.

## Materialize in an authorized local checkout

1. Check out the exact reviewed PR head; verify current main, migration history, and clean worktree. Run `supabase --version` and `supabase migration new --help`. Use the approved existing CLI version; do not install a paid service.
2. Generate a filename using `supabase migration new buffer_native_draft_claims` in the local checkout. Copy the exact fixture bytes into the generated migration file, compare with `cmp`, and retain a regression check for exact equality. Do not invent a timestamp or use a hosted database as a scratch environment.
3. Apply the generated migration to a disposable local database only. Inspect grants, RLS, constraints and trigger; run local advisors and migration list; run `node --test scripts/buffer-draft-ledger.test.mjs scripts/buffer-draft-ledger-db.test.mjs` and `npm run qa:postgres`. Include independent-connection contention, client SELECT/INSERT/UPDATE/DELETE denials, server immutable-column and delete denials, no confirmation without receipt, duplicate receipt denial, valid observe/confirm, and no changes after invalid requests.
4. Commit the generated migration and equality regression in the existing governed branch, obtain exact-head CI and independent review. Never activate the writer until trusted queue/media/rights/disclosure evidence, native account capability, and no competing legacy dispatch are independently verified.

## Production deployment gate

Only after reviewed migration, current project/schema preflight, approved deployment and recovery plan: apply once to the dedicated BlindBoxAI project using the established migration mechanism. Record exact migration version and deployment evidence. Check table RLS, schema grants, trigger and constraints by read-only queries; confirm service role can access the intended REST table without granting any client role access. Do not insert test rows in production or invoke Buffer during schema verification. Keep publication disabled until all integration and owner/native review gates pass.

If the migration fails, stop and reconcile; do not blindly retry or change privileges to make it pass. Once any real claim exists, preserve the table and receipt history. Rollback is disabling the new writer and reconciling observed provider IDs, not dropping the table, resetting claims, or resurrecting Blue dispatch.

## Current limitations

The execution environment has Node but no Supabase CLI or local PostgreSQL server binaries, and cannot resolve GitHub for checkout. SQL body and local materialization steps are ready; the actual CLI-generated timestamped migration, local advisors and production application remain pending. Hosted CI and independent review are required on this new commit. This document does not claim that production is migrated or integrated.
