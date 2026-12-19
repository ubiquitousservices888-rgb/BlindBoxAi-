# AGENTS.md — Multi-AI Working Protocol

## The rule everything else depends on

**Evidence travels between AIs as complete raw output, never as another AI's prose summary.**

A summary of a command is not evidence. Keep commands and complete unedited output in access-controlled storage for authorized reviewers only. This overrides all raw-output instructions below. Public GitHub records, logs and context transfers may contain only sanitized excerpts and non-sensitive evidence IDs. Exclude credentials, buyer communications, private analytics and unpublished business data.

## State vocabulary

CODED → COMMITTED → PUSHED → PR OPEN → CI PASSED → MERGED → DEPLOYED → LIVE VERIFIED

"Working", "done", and "shipped" are not states.

## Every claim ships with evidence

- Code changed: commit SHA plus git diff --stat output
- Pushed: branch name plus push output
- Merged: merge commit SHA plus the command confirming it on main
- Deployed: deployment ID plus HTTP status from a live fetch
- Behaviour works: command run plus complete unedited output
- Something absent: the grep or find run plus its empty result

No evidence means report it as UNVERIFIED. That is an acceptable answer and is preferred over an unsupported claim.

## Familiarization and documentation authority

Before writing to a resumed or unfamiliar project:

1. Read `docs/CURRENT_STATE.md`.
2. Inspect current `main` and relevant open PRs.
3. Trace the actual execution path for any protected action.
4. Mark unsupported claims `UNVERIFIED`.
5. Identify and flag superseded documentation before changing architecture.

When sources disagree, observable production behavior and raw evidence outrank `main`; `main` outranks documentation; documentation outranks historical branches and summaries.

Use `docs/CONTEXT_TRANSFER.md` for every substantial agent/thread handoff. A Context Transfer is orientation, not evidence.

Run `npm run docs:state-check` after changing protected workflow topology or pipeline documentation.

## Protected paths

Protected actions: public publishing, payments, authentication, deletion, anything reaching an external account.

Before changing a protected path:

1. Trace every execution path that can reach the protected action
2. Run a disposable end-to-end test FIRST
3. Only then change the architecture

Architecture changed ahead of a test is a hypothesis, not a fix. An audit suggesting a better design does not waive the test.

## Prohibited

- Reporting a merge as a deployment
- Claiming a feature exists because an env var, document, or earlier plan references it. Verify in the code.
- Creating any path around an owner approval gate
- Printing secret VALUES. Names only, always.
- Contradicting a previously recorded decision without flagging the conflict explicitly

## Disagreement between AIs

Do not defend a position. Run the command that settles it and paste the output. Two AIs agreeing is not evidence. Output is evidence.

## Roles

Write access belongs to whichever agent the owner has authorised. The reviewing agent reads raw evidence and separates verified findings from hypotheses. Neither agent is a source of truth. The repository and observable production behaviour are.

## Mandatory pre-push code quality gate (all AI coding work)

This rule applies to every code change, including fixes suggested by another AI. A second AI review is not a substitute for verification.

1. **Lock the scope.** Record the repository, exact PR/branch, current head SHA, permitted files, and approval limits. Recheck the head before writing. If it moved unexpectedly, stop instead of overwriting another change.
2. **Read the complete target.** Inspect the actual file, its callers, relevant tests and the CI job that will exercise it. Do not patch from partial screenshots or assumptions.
3. **Prepare a minimal, exact edit.** Use an exact patch or carefully checked full-file replacement. Preserve all unrelated lines. When editing through code generation, guard against string interpolation, quoting, backslashes, regular expressions and replacement characters such as $ and &. Never trust a generated patch without inspecting its final text.
4. **Check before pushing.** On the *final edited bytes*, run the language's syntax/compile check and targeted tests when applicable (for JavaScript, use Node's syntax check where supported). Run negative/positive regression cases for guards and approval boundaries: prove a forbidden change fails and an allowed change passes. Check whitespace and inspect the full diff and changed-file list.
5. **Fail closed on missing evidence.** If the environment cannot execute a required check, label that check UNVERIFIED and arrange a check before claiming readiness. Do not describe a readback, a review, or a previous commit's green checks as a test of the new code. Do not silently push unverified code as though it passed.
6. **Push safely and read back.** Verify only permitted files changed, confirm the exact commit and branch after pushing, and re-read every modified file to catch formatting or escaping damage. Never force-push or merge merely to finish the task.
7. **Wait for the matching release gate.** Report the results for the **new head SHA**, not an earlier SHA: Preflight, Test, Build, Audit, and any conditional production smoke. Diagnose a failure from job logs, fix the root cause, and repeat checks before calling the PR ready. A passing PR check does not prove deployment or revenue.
8. **Respect owner control.** Merge, deploy, live publish, external-account writes, payment changes, and anything affecting immutable native Buffer owner approval remain subject to their separate authorization and existing gates.

Every PR handoff should include: exact changed paths, commit SHA, sanitized verification commands/results or an explicit UNVERIFIED label, known remaining risks, CI run URL, and a precise statement of whether it was merged or deployed.

**Stop condition:** Never mark a coding task COMPLETE if final-source verification or required CI failed, is running, or was skipped without a stated reason.

## Unified REA, Family AI and Repair Bot execution loop

The goal is one coordinated BlindBoxAI system; this protocol is guidance for humans and agents, not an implemented unified runtime. The following are original operating rules informed by public planning, evaluation, agent-coordination and workflow patterns; they add no third-party code, dependency, paid inference, scheduler, or publishing authority.

1. **Plan against an observable outcome.** Select one revenue-relevant blocker, record the exact baseline revision, owner-authorized scope, expected outcome, cost ceiling, and a reproducible acceptance test. Reuse an existing PR or workflow when it owns that capability. Do not create a competing runtime.
2. **Keep one writer and an independent read-only reviewer.** Repair Bot's offline EPN checks landed in #351. Use the [REA audit review index](tools/rea-funnel-audit/README.md#review-index) for local observations, historical regression links and Family AI review limits. Keep `/ai-family/feed` public facts and questions only. Hand off the exact revision, sanitized findings, non-sensitive evidence IDs, scope and acceptance test through `docs/CONTEXT_TRANSFER.md` and the owning PR. Only existing authorized execution paths may write or reach external accounts. Agent agreement never substitutes for raw evidence.
3. **Baseline, change, evaluate.** Name the failing boundary and the observation that would disprove the diagnosis. Reproduce it through the affected interface, add a failing regression, make the smallest correction and rerun that case plus an allowed control. Preserve the baseline and compare the same cases before and after. Give the reviewer the original and repaired evidence for the exact revision. Retain only improvements supported by comparable evidence and passing negative and positive regression tests. Record failed experiments too. Do not weaken a security, content-rights, attribution, disclosure, or owner-approval gate to improve a metric.
4. **Break repeated failure loops.** For each failed attempt record the head SHA, failing check, stable error class, attempted remedy and raw result. If the same failure persists after two materially distinct repair attempts, stop retrying that remedy, inspect the underlying boundary and choose a different evidence-backed strategy or report the exact blocker. Do not rerun unchanged failed jobs merely to generate activity. Never bypass required checks.
5. **Follow the applicable commercial funnel.** Prioritize existing assets and confirmed demand. For review-video affiliate work, the target sequence is content, qualified visits, tracked CTA, native Buffer draft when the cutover is verified live, signed reviewer clearance and owner-authorized release, independently verified publication for each approved destination (YouTube and TikTok are the primary targets), and provider-attributed orders and commissions. PR #344 source is merged; production activation and immutable owner-approval artifact implementation remain UNVERIFIED. Never count a draft as publication or withhold valid single-channel attribution. Other paths, including direct products and Pro, must use their own provider-specific conversion and approval evidence. Keep clicks, drafts, pending commissions, settled cash, costs and profit separate. No synthetic traffic, unapproved spend, duplicate post or unsupported revenue claim.
6. **Close the loop with evidence.** Keep one context transfer and the exact current PR head, raw test results, independent findings, deployment evidence and provider receipts where applicable. An offline test or merged change is not live verification. Apply the existing state vocabulary and protected-action rules above. When evidence is unavailable, label it UNVERIFIED and identify the next permitted check.

Reference patterns (not vendored implementations): https://github.com/obra/superpowers ; https://github.com/addyosmani/agent-skills ; https://github.com/karpathy/autoresearch ; https://github.com/crewAIInc/crewAI ; https://github.com/anthropics/claude-cookbooks .
