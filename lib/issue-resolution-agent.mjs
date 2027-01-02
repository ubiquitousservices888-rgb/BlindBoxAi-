/**
 * Issue Resolution Agent: deterministic, read-only triage.
 * It cannot edit GitHub, merge PRs, resolve threads or close issues.
 * The Wheel's durable claim store and independent reviewer own those gates.
 */
const STATES = new Set(["open","closed"]);
const SEVERITIES = new Set(["critical","high","moderate","low"]);
export function triageIssues(items, {projectId,coordinationIssue=343}={}) {
  if(typeof projectId!=="string" || !projectId.trim() || !Array.isArray(items))
    return {status:"blocked",reason:"invalid-input"};
  const seen=new Set(), queue=[];
  for(const issue of items) {
    if(!issue || !Number.isSafeInteger(issue.number) || issue.number<1 ||
       typeof issue.title!=="string" || !issue.title.trim() ||
       !STATES.has(issue.state) || !SEVERITIES.has(issue.severity) ||
       issue.projectId!==projectId)
      return {status:"blocked",reason:"invalid-or-cross-project-issue"};
    if(seen.has(issue.number)) return {status:"blocked",reason:"duplicate-issue"};
    seen.add(issue.number);
    if(issue.state==="closed") continue;
    const blockers = [
      ...(issue.ciFailed!==false?["ci-not-confirmed-passing"]:[]),
      ...(issue.securityFinding!==false?["security-clearance-unverified"]:[]),
      ...(!Number.isSafeInteger(issue.unresolvedReviewThreads)||issue.unresolvedReviewThreads!==0?["review-threads-unverified-or-open"]:[]),
      ...(issue.independentReviewApproved!==true?["independent-review-unverified"]:[]),
      ...(issue.productionVerified!==true?["production-unverified"]:[]),
      ...(issue.testsPassed!==true?["tests-unverified"]:[]),
      ...(issue.ownerApproval!==true?["owner-approval-unverified"]:[]),
      ...(!(typeof issue.owner==="string"&&issue.owner.trim())?["owner-unassigned"]:[]),
    ];
    queue.push(Object.freeze({
      projectId,issueNumber:issue.number,title:issue.title,
      severity:issue.severity,owner:typeof issue.owner==="string"&&issue.owner.trim()?issue.owner:null,
      blockers,readyToClose:blockers.length===0,
      coordinationIssue,
    }));
  }
  const rank={critical:0,high:1,moderate:2,low:3};
  queue.sort((a,b)=>rank[a.severity]-rank[b.severity]||a.issueNumber-b.issueNumber);
  return {status:"triaged",queue};
}
