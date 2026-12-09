# Daily BlindBox product pipeline

**Documentation status: STAGING AND VALIDATION ONLY.** The daily validation
workflow checks product and caption eligibility. The separate autonomous
affiliate workflow can stage candidates while enabled. Its Buffer image
publish job and the `npm run daily:publish` command are retired in the native
Buffer cutover source. The deployed configuration is tracked in
[CURRENT_STATE.md](./CURRENT_STATE.md).

## Category-wide scope and eligibility

BlindBoxAI's general pipeline covers **all blind-box collectible brands and series**. It has no Labubu, POP MART, or other brand allowlist. Labubu-specific scripts remain optional specialist workflows; they do not define the platform's product scope.

A series becomes eligible for autonomous affiliate marketing only when at least one figure record has all of the following:

- `needsReview: false`, meaning the transaction evidence has completed human review;
- finite `resaleLow` and `resaleHigh` values in USD, both greater than zero, with `resaleHigh >= resaleLow`;
- a non-empty, non-placeholder `evidence` description of the reviewed transaction data.

This gate proves observed positive-dollar market activity. It does **not** claim profit, appreciation, demand, or future value. A valid series that has not cleared the gate remains available as collector research but cannot be selected for autonomous affiliate promotion.

Every social CTA remains on `https://www.blindboxai.com/series/{slug}` and includes the affiliate disclosure. The series page owns the tracked active-listing buyer path; raw eBay URLs are forbidden in social copy. The release gate audits active buyer links separately from sold-comparison research links across representative Labubu, HIRONO, SKULLPANDA, SMISKI, and Unicorno queries.

## Historical affiliate records

The GitHub state issue retains the original candidate states and Buffer
channel post IDs. Earlier successful or partial receipts remain available for
read-only reconciliation. Keep their exact post IDs and campaign links.
Leave old publication runs closed and preserve their artifacts through the
governed cutover described in
[native-buffer-ledger-migration.md](./native-buffer-ledger-migration.md).

Use `npm run daily:validate` and `npm run daily:test` for disposable
validation. The legacy workflow needs to remain disabled for native Buffer
activation while it is in the retirement inventory. Keep credentials out of
source, artifacts, issue state and logs.
