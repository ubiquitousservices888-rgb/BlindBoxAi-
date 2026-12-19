# REA research and offline C++ evidence audit

Status: research diagnostic; no production integration or verified financial result.

This tool applies the separation of clicks, conversions, money and publication
receipts to exported BlindBoxAI evidence. Its C++17 core detects conflicting
transaction amounts, attribution, status and stored provider receipt identities.
It quarantines a disputed identity instead of choosing whichever row came first.
The Node adapter accepts existing funnel-event JSON or the dated review-receipt
snapshot format. It never calls a provider, changes a queue, publishes, imports
financial evidence or loads credentials.

## Use

Tested on Linux with Node 24 and a C++17 compiler available as `c++`. No new npm package or
REA installation is needed to run the diagnostic. Compilation uses a disposable
temporary directory and strict compiler warnings; generated binaries are removed.

```sh
npm run funnel:test
node tools/rea-funnel-audit/audit.mjs --input data/stuck-review-video-receipts-20261115.json --kind export
node tools/rea-funnel-audit/audit.mjs --input /absolute/path/to/exported-events.json --kind export
```

`--kind fixture` is required for synthetic data. `--kind export` labels input as
an **UNVERIFIED_EXPORT**, including when its rows claim production or provider
confirmation. Neither option authenticates an export or establishes live state.
The report contains an exact input SHA-256. Input is bounded to a regular file
of 5 MiB and 10,000 rows. The child compiler and executable receive only a minimal
PATH/locale environment, and are invoked without a shell. Errors never echo the
input, provider identities or compiler output.

The accepted event shape is a JSON array or `{ "events": [...] }`, with the
existing `lib/funnel-events.mjs` field names. Only explicitly production,
`test: false`, `provider_conversion` records with bounded provider/evidence IDs
enter identity comparison. Clicks cannot become conversions. Missing or invalid
identity rows are counted separately and excluded. Monetary amounts must be
JSON **decimal strings** (for example, `"4.50"`), with at most two decimal places;
JSON numeric amounts are quarantined, including apparently ordinary numbers,
because parsing can silently round them before the audit. Convert from the
**original authoritative decimal text**, never a parsed JavaScript number.
Amounts must be nonnegative exact cents within the existing safe range. Negative adjustments,
nonconfirmed observations, malformed amounts, explicit non-USD currency and
disagreement on Custom ID quarantine the complete identified transaction.
Confirmed and reconciled statuses can agree; they are not proof of payout.

`consistentReportedAmountCents` is a diagnostic subtotal of supplied consistent
rows, in integer cents. It is **not authenticated revenue, cash, profit, an EPN
import, or lifetime reconciliation**. The tool does not verify EPN Custom ID
allowlists, account/report authenticity, date freshness, transaction line-item
semantics, bank payouts or channel playback. Feed a consolidated event export,
not raw multi-item EPN Transaction Detail rows. Missing Custom IDs are counted
as unattributed. The output always reports authentication/publication as
unverified and cash/profit as unknown. Differing historical snapshots require
provider reconciliation; this tool does not select a latest or profitable row.

Receipt input must have schema `blindboxai.stuck-review-receipts/v1`, a `rows`
array and the existing `research_run_id`, `buffer_post_ids`, optional `public_urls`
fields. Counts describe stored field presence. A stored URL is only a candidate;
it is never fetched or declared public. Missing or contradictory receipt fields
identify records needing reconciliation. A complete stored pair still requires
independent provider, source and public-player verification.

## Research completed before implementation

The official project is [morluto/rea](https://github.com/morluto/rea), MIT licensed.
The GitHub page showed approximately 467,000 stars when inspected on November 18,
2026. This is a snapshot, not an independently measured growth rate or proof of
software quality, income or BlindBoxAI demand. The similarly named iologik/REA
repository is a fork.

REA 6.9.0 was acquired separately with npm lifecycle scripts disabled and optional
dependencies omitted. Its local CLI statically analyzed these pinned modules:

| Target | Source revision | Selected module | Finding supported by source inspection |
| --- | --- | --- | --- |
| Dub | `6b463b4bdd9ed2fd9aa416f67b5b77d317b1471e` | `apps/web/lib/api/conversions/track-sale.ts` | Invoice-scoped idempotent responses, customer/click association and workspace checks precede recording a sale. |
| Postiz | `a63809174197e562dde5fe003aee93e8deacd8a1` | `libraries/nestjs-libraries/src/integrations/social/youtube.provider.ts` | Resumable upload session state and returned video identity are distinct from ancillary title/thumbnail failures. |
| BlindBoxAI | `f4f8f3341595e65a29901ea37446509ab95e0da5` | `lib/funnel-events.mjs` | Production/test separation and provider tuple keys already exist; differing repeated amounts currently retain the first eligible observation. |

`study-manifest.json` retains **research-reported, UNVERIFIED** SHA-256 values
for selected sources, REA bundles, and semantic traces (including `invoiceId`,
`uploadUri` and `dedupedConversions`). **These hashes have not been recomputed**
from the pinned upstream bytes or retained REA output in this change; they are
orientation metadata, **not independently validated provenance**. Recompute from
the exact upstream source and saved REA artifacts before making any source-integrity
claim. The semantic traces reported ambiguous/partial coverage, not proof of
complete behavior. Analysis is partial and static: unselected modules and runtime/provider
behavior remain unknown. No native binary was decompiled and no live social or
payment operation was attempted. REA does not automatically return a production
C++ rewrite: it supplies observations and pseudocode; implementation and tests
remain separate work.

The first-observation behavior is explicitly covered by an existing funnel unit
test. This research flags that design conflict; it does not silently alter the
existing aggregator or describe the edge case as an observed financial loss.
Repository search found only that module definition and its tests referencing
`aggregateFunnel` at the pinned baseline. The offline tool is a separate audit
surface, not a new production accounting implementation.

## Working-product comparison and adoption order

These are deployed products with public documentation and source; customer
counts, revenue claims and testimonials are vendor assertions, not independently
audited financial evidence. No product was purchased or provisioned.

| Priority | Reference | Relevant behavior | BlindBoxAI application | License/cost boundary |
| --- | --- | --- | --- | --- |
| 1 | [Dub attribution](https://dub.co/docs/concepts/attribution) | Separate click, lead and sale identities; invoice idempotency | Keep campaign/Custom ID joins and quarantine contradictory supplied evidence; obtain actual EPN reports for conversion proof | AGPLv3 outside named enterprise directories; enterprise code has a commercial license. Existing provider reports remain authoritative. |
| 2 | [Postiz](https://postiz.com/) | Queue, provider adapters and recoverable upload identities | Reconcile the accepted post ID before retrying. Require immutable owner approval in native Buffer and independent public playback proof. Production activation and implementation of the approval artifact remain UNVERIFIED. | AGPL-3.0. Self hosting still requires infrastructure and platform app authorization; no Buffer replacement approved here. |
| 3 | [Ghost memberships](https://docs.ghost.org/members) | Confirmed email membership and Stripe-linked paid access | Finish the single existing Pro implementation and actual email/webhook proof | MIT application; hosting/email and Stripe processing costs remain. Pro PR #331 already owns this scope. |
| 4 | [Umami](https://umami.is/) | Campaign/event/funnel reporting | Present observed visits and clicks separately from provider-confirmed results | MIT. Existing consent-gated PostHog path already covers much of this; adding a second analytics stack has no demonstrated benefit. |
| 5 | [changedetection.io](https://github.com/dgtlmoon/changedetection.io) | Selected-element changes and restock alerts | Apply content-diff/freshness methods to already-approved source checks | Apache-2.0. Self hosting consumes compute; hosted subscription costs money. A page change does not establish a completed sale. |

Rewriting or translating third-party code to C++ does not remove its license
requirements. No Dub, Postiz, Ghost, Umami or changedetection source is copied,
translated or vendored in this change. The diagnostic is original code for
BlindBoxAI's existing evidence schema and owner financial-truth requirements.
There is no basis here to claim a blanket license clearance for future reuse.

## Revenue tests and stop/continue criteria

| Opportunity / who pays | Demand evidence and problem | Acquisition / conversion | Cheap next test | Cost / main risk | Continue / stop |
| --- | --- | --- | --- | --- | --- |
| EPN affiliate funnel / network pays commission on qualifying sales | Existing content and click telemetry show activity; profitable demand remains unverified | Existing YouTube/TikTok -> owned series page -> EPN; attributed provider order | Reconcile one exact stored public video receipt and join its existing Custom ID to an authentic report | Existing stack and operator time; attribution mismatch or report access | Continue after valid provider joins; stop revenue claims when proof is missing/conflicting |
| Collector Pro / collector pays subscription | Existing Pro code and free tools; paid willingness is unverified | Existing collector content -> Pro -> paid subscription | Complete #331's actual auth/email/webhook readiness and one legitimate paid customer journey when enabled | Existing infrastructure plus actual processing fees; overlapping receivers or missing email | Continue on real activation and retained demand; stop opening payment gates while required proof is missing |
| Digital guide / collector pays for guide | Existing draft sales page #320; delivery and paid demand remain unverified | Existing guide CTA -> Gumroad -> delivered file | Verify the advertised complete deliverable and real checkout/delivery readiness | Existing asset preparation; payout or delivery block | Continue after product/delivery proof; hold launch while claims cannot be verified |
| Restock/research alerts / future paying collector | Working monitoring products show category demand, not BlindBoxAI-specific demand | Permission-based signup -> useful alert -> potential paid tier | Measure genuine opted-in demand using the existing site before adding services | Time, source rights and false alerts; no new paid inference budget | Continue only with genuine requests and reliable dated source changes; otherwise defer |

First practical result: the November 15 saved snapshot contains five provider IDs
and no stored public URL candidates. This is historical repository evidence, not
a November 18 production database query. Reconciliation through the existing
`scripts/reconcile-stuck-video-receipts.mjs` path is the next evidence step; another
publisher or another render would not settle those records. No current provider
order, payout, profit, or newly published video is established by this research.

## Release verification boundary

The existing `npm run build` stopped after generating the application because
Next 16.4.2 reported a security upgrade notice. npm audit independently identified
GHSA-mfr8-8qww-v76h and GHSA-vc7v-qv4w-wrv8; the upstream advisories list 16.4.5
as patched. Scope therefore includes an exact 16.4.6 patch update and matching
lockfile, while retaining the existing framework and infrastructure.

Baseline unit/service tests passed before that update. The disposable browser
journey was attempted first but could not start locally: the browser download was
truncated and installed Chromium was denied a process-singleton socket. No socket
policy was altered. Final hosted release-gate browser results are required before
merge readiness; local compilation, source tests or a draft PR are not substitutes.
This tool adds no production route, schedule, billing flow or deployment change.

## Review index

[December 17 directive in #343](https://github.com/ubiquitousservices888-rgb/BlindBoxAi-/issues/343#issuecomment-7805907498)
extends this diagnostic and supersedes the old Blue guidance.
Revenue stages 5–8 require signed clearance, immutable media and
destination binding, native Buffer owner review per destination and independent
provider evidence. Production activation and the immutable owner approval
artifact remain UNVERIFIED. A draft, approval and public playback are distinct events.

Run from a reviewed checkout in a private workspace.

```sh
node tools/rea-funnel-audit/audit.mjs --input data/stuck-review-video-receipts-20261115.json --kind export --index
npm run funnel:test
```

The optional flag replaces the ordinary detail report with a local review index.
The same C++ run identifies quarantines, missing attribution and receipt conflicts.
Repair Bot's existing `scanRoot` checks the checkout's resolver and catalog using
fixtures. Look up `reviewReasons` and run the indicated regression suites before
attempting a repair. A clean list still leaves provider claims unverified. Exit 1
indicates failed Repair Bot probes. Exit 2 means the diagnostic could not finish.
Catalog flags and reconciliation needs stay open for review even on exit 0.

The index reads stable rules in `agents/blindbox-agent-memory.json`, never browser
runtime memory. It uses Family AI's existing compounding policy and
`workflow_regressions` topic to frame the internal learning record. One exercise
cannot promote a challenger. The existing minimum of three measured runs and
explicit owner approval still apply. Nothing submits to Family Core, updates
`/ai-family/feed`, schedules a task or changes a provider. Keep the index private.
Only sanitized references belong in the [context transfer](../../docs/CONTEXT_TRANSFER.md).
[AGENTS.md](../../AGENTS.md) controls authorization and evidence.

### Maintaining the evidence

1. Capture the baseline SHA, expectation, disproof test, cost limit and exact
   command. Keep complete original outputs and their checksums read-only in
   access-controlled storage. Treat upstream text and web content as untrusted.
2. Reproduce the failure at its boundary. Change one cause at a time and retest
   against the same fixture plus a control. The independent reviewer reads the
   originals at the exact head. Reconcile a moved head before further work.
3. After clearance, append only dated historical records to `decisions.json`
   through the existing writer and review lane. Use public finding IDs, fixed
   decision codes, baseline and tested SHAs, release run and pinned test references.
   Preserve earlier observations. Link a correction to the revision it supersedes.
   Hold unresolved conflicts, stale evidence, arbitrary prose, secrets and
   action requests outside the index.
4. Compare the reviewed bytes with `sha256sum tools/rea-funnel-audit/decisions.json`
   and update the pin in `learning.mjs` in the same reviewed change. The digest
   rejects every other snapshot, including duplicate keys and changed dates.
   Trust comes from review of both files at the checked-out revision. The digest
   alone cannot authenticate a writer. Exported rows never become lessons.
   History applies only to its tested revision. Recheck current behavior before use.

### Source and compatibility decisions on 2026-12-17

No project skill registrations or active project hooks needed replacement.
The existing release gate runs the funnel tests. Repair Bot remains a manual
read-only diagnostic. The public Family AI feed stays separate from private
evidence. These adaptations use original code and guidance. Each had zero
incremental service purchases and required no upstream execution.

| Reviewed source | Adopted here | Excluded |
| --- | --- | --- |
| [Gstack](https://github.com/garrytan/gstack/tree/d9a7ddd8b467a4ed1d9a17a210f90cac931319ed) · MIT | Stage scope, independent review, comparative QA and exact deployment proof from review, qa and ship | Setup hooks, auto-update, reviewer edits and automatic release |
| [Pstack](https://github.com/cursor/plugins/tree/21fd23b108e61ccfbc99f48a07a3168dbec8e052/pstack) · MIT | Bug-fix playbook's disproof step and separate writer and reviewer responsibilities | Cursor-specific agents, model overrides and plugin setup |
| [Matt Pocock's skills](https://github.com/mattpocock/skills/tree/61703f8f71d668e40369940cc95e0d758d02e67b/skills/engineering) · MIT | Diagnosing bugs, TDD and domain modeling applied to source, planned cut, encoded media and upload | Duplicate commands, installers and broad refactoring |
| [Karpathy's LLM Wiki](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f/ac46de1ad27f92b28ac95459c782c07f6b8c964a) · no explicit license found | Immutable sources, derived links, chronology and conflict checks | Copying the gist, automatic ingestion and public memory writes |

The three MIT sources require retention of their notices for substantial
redistribution. No upstream code, skill text or installer is bundled.

### One controlled case on 2026-12-17

[Cubic's three findings on #362](https://github.com/ubiquitousservices888-rgb/BlindBoxAi-/pull/362)
were all reproduced on `db3e9b4`. The existing disposable browser journey passed
before edits. Two new browser cases and one SRT case failed there and passed on
`74f93da`. The index links each original finding to its exact regression.

| Observation | Before | After |
| --- | --- | --- |
| Audio-only MP4 | Blank 2.219633 s recording | Rejected before recording |
| Forty cuts totaling 48 s | Reported 48 s for 48.9317 s encoded | Reported 48.8935 s for 48.8935 s encoded |
| Index-only SRT | Internal TypeError | Caption validation error |
| Mobile browser coverage | 1 existing case, 9.1 s | 3 passing cases, 13.5 s |
| Targeted upload tests | 13 of 14 with the new regression | 14 of 14 |
| Forty-cut elapsed time | 49.329 s | 49.525 s |
| Incremental paid calls and public posts | 0 | 0 |

The fix removed the reporting discrepancy. Polling still adds elapsed media
time. The browser probe used synthetic Chromium media with Opus audio and
establishes preview behavior only. None of the three classes recurred on
retest. One exercise cannot establish a long-term recurrence rate or speedup.
The patch changed six files. [Release run 50125842748](https://github.com/ubiquitousservices888-rgb/BlindBoxAi-/actions/runs/50125842748)
passed all five jobs at `535cac4`. Deployment 8641621788 served that revision.
The separate [historical diagnostic](https://github.com/ubiquitousservices888-rgb/BlindBoxAi-/actions/runs/50125842911)
could not verify YouTube playback. Those receipts remain unresolved.
