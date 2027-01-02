/** Independent review evidence validator. Pure, fail-closed, no self-approval. */
const nonempty = x => typeof x === "string" && x.trim().length > 0;
export function verifyIndependentReview({author,reviewer,headSha,reviewedSha,decision,findings=[],unresolvedThreads}={}) {
  const blockers=[];
  if(!nonempty(author)||!nonempty(reviewer)||author.toLowerCase()===reviewer.toLowerCase()) blockers.push("independent-reviewer-required");
  if(!/^[0-9a-f]{40}$/i.test(headSha||"") || headSha!==reviewedSha) blockers.push("review-must-match-head-commit");
  if(decision!=="APPROVED") blockers.push("explicit-approval-required");
  if(!Array.isArray(findings)||findings.some(f=>!f||typeof f!=="object"||!nonempty(f.id)||!["resolved","accepted-risk"].includes(f.disposition))) blockers.push("unresolved-review-findings");
  if(!Number.isSafeInteger(unresolvedThreads)||unresolvedThreads!==0) blockers.push("review-threads-not-cleared");
  return Object.freeze({approved:blockers.length===0,blockers:Object.freeze(blockers)});
}
