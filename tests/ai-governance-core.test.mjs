import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCommand, createWheel, createREAPlan } from "../lib/ai-governance-core.mjs";
const cmd = (id="r1", capability="research", resourceKey="target-a") => ({id,capability,resourceKey,projectId:"blindboxai"});
const policy = {projectId:"blindboxai",allowedCapabilities:["research","publish"]};
const store = () => { const used = new Set(), locked = new Set(); return {async claim({projectId,id,resourceKey}) { const key=projectId+":"+id, resource=projectId+":"+resourceKey; if(used.has(key)||locked.has(resource)) return false; used.add(key); locked.add(resource); return true; }}; };
test("commands require project, capability and resource scope", () => {
  assert.equal(evaluateCommand(null,policy).allowed,false);
  assert.equal(evaluateCommand({...cmd(),projectId:"another"},policy).allowed,false);
  assert.equal(evaluateCommand({...cmd(),resourceKey:""},policy).allowed,false);
  assert.equal(evaluateCommand(cmd(),policy).allowed,true);
});
test("missing durable claim adapter fails closed",async()=>{
  const wheel=createWheel({policy,executors:{research:async()=>42}});
  assert.equal((await wheel.dispatch(cmd())).reason,"trusted-adapter-required");
});
test("atomic claim prevents duplicate and overlapping resource execution",async()=>{
  let count=0;const wheel=createWheel({policy,claimStore:store(),executors:{research:async()=>++count}});
  assert.equal((await wheel.dispatch(cmd())).status,"completed");
  assert.equal((await wheel.dispatch(cmd())).reason,"duplicate-or-conflicting-command");
  assert.equal((await wheel.dispatch(cmd("r2"))).reason,"duplicate-or-conflicting-command");
  assert.equal(count,1);
});
test("sensitive operations require trusted verifier, never caller approval object",async()=>{
  const claimStore=store(), executors={publish:async()=>true};
  const command={...cmd("p1","publish"),approvals:{"p1":{approved:true}}};
  assert.equal((await createWheel({policy,claimStore,executors}).dispatch(command)).reason,"approval-verifier-required");
  assert.equal((await createWheel({policy,claimStore,executors,verifyApproval:async()=>false}).dispatch(command)).reason,"verified-owner-approval-required");
  assert.equal((await createWheel({policy,claimStore,executors,verifyApproval:async()=>true}).dispatch(command)).status,"completed");
});
test("failed executor preserves claim for reconciliation",async()=>{
  const claimStore=store(), wheel=createWheel({policy,claimStore,executors:{research:async()=>{throw Error("secret")}}});
  assert.equal((await wheel.dispatch(cmd())).reason,"executor-failed-reconciliation-required");
  assert.equal((await wheel.dispatch(cmd())).reason,"duplicate-or-conflicting-command");
});
test("REA requires explicit authorization scoped to target",()=>{
  assert.equal(createREAPlan({target:"a",objective:"audit"}).status,"blocked");
  assert.equal(createREAPlan({target:"a",objective:"audit",authorization:{allowed:true,scope:"b"}}).status,"blocked");
  assert.equal(createREAPlan({target:"a",objective:"audit",authorization:{allowed:true,scope:"a"}}).status,"planned");
});
