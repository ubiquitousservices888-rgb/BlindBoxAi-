/** REA public-interface study: clean-room feature mapping, never copying proprietary code. */
export const REA_REFERENCES = Object.freeze([
  Object.freeze({name:"LangGraph",url:"https://github.com/langchain-ai/langgraph",pattern:"checkpointed-state-and-human-interrupts",target:"durable-wheel-checkpoint-adapter"}),
  Object.freeze({name:"OpenHands",url:"https://github.com/All-Hands-AI/OpenHands",pattern:"isolated-agent-execution-and-observable-events",target:"sandboxed-repair-executor"}),
  Object.freeze({name:"GitHub Copilot",url:"https://docs.github.com/en/copilot",pattern:"pull-request-review-and-feedback",target:"independent-review-evidence-adapter"}),
]);
const valid=x=>typeof x==="string"&&x.trim().length>0&&x.length<=128;
/** Produces an inspection plan, not a claim that code was inspected or a deployment occurred. */
export function planPublicREA({projectId,target,authorization}={}) {
  if(!valid(projectId)||!valid(target)||!authorization||authorization.allowed!==true||authorization.scope!==target||authorization.projectId!==projectId) return {status:"blocked",reason:"scoped-authorization-required"};
  const reference=REA_REFERENCES.find(x=>x.name===target);
  if(!reference)return {status:"blocked",reason:"unsupported-reference"};
  return {status:"planned",projectId,target,referenceUrl:reference.url,pattern:reference.pattern,implementationTarget:reference.target,steps:[
    "inspect-public-docs-and-permitted-source",
    "record-license-and-provenance",
    "write-original-interface-contract",
    "implement-smallest-adapter",
    "test-failure-and-recovery-paths",
    "obtain-independent-review",
    "verify-owner-gated-release"
  ],restrictions:["no-private-code-or-credential-extraction","no-license-bypass","no-unapproved-publishing-or-spending","no-production-claim-without-live-evidence"]};
}
