/** Durable checkpoint contract inspired by publicly documented checkpointing patterns.
 * This is an original adapter, not a LangGraph implementation or integration.
 * Production store must provide atomic compare-and-set and durable reads.
 */
const valid=x=>typeof x==="string"&&x.length>0&&x.length<=128;
export function createCheckpointCoordinator({store,projectId}={}) {
  if(!valid(projectId)||typeof store?.read!=="function"||typeof store?.compareAndSet!=="function") throw new TypeError("durable-checkpoint-adapter-required");
  const key=runId=>projectId+":"+runId;
  return Object.freeze({
    async read(runId){if(!valid(runId))return {status:"blocked",reason:"invalid-run-id"};const record=await store.read(key(runId));return record??{status:"missing"};},
    async advance({runId,expectedVersion,nextState,approvalVerified=false}={}){
      if(!valid(runId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||!["running","awaiting-approval","completed","failed"].includes(nextState))return {status:"blocked",reason:"invalid-transition"};
      if(nextState==="completed"&&approvalVerified!==true)return {status:"blocked",reason:"approval-required-for-completion"};
      const record=Object.freeze({version:expectedVersion+1,state:nextState});
      let saved=false;
      try{saved=await store.compareAndSet(key(runId),expectedVersion,record);}catch{return {status:"blocked",reason:"checkpoint-store-error"};}
      return saved===true?{status:"saved",record}:{status:"blocked",reason:"stale-or-conflicting-checkpoint"};
    }
  });
}
