import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLegacyWorkflowQuiescenceVerifier } from '../lib/buffer-native-legacy-workflows.mjs';

const paths = {357788361:'.github/workflows/publish-approved-reviews.yml',350417525:'.github/workflows/manual-reviewed-video.yml',374487688:'.github/workflows/hair-salon-owner-approval.yml',330594288:'.github/workflows/autonomous-video.yml',369965348:'.github/workflows/owner-blue-live-verify-once.yml',341546643:'.github/workflows/autonomous-affiliate-loop.yml'};
function fixture(alter = () => undefined) {
  const calls = [];
  const verify = createLegacyWorkflowQuiescenceVerifier({token:'disposable',fetchImpl:async (url, init) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin,'https://api.github.com');
    assert.equal(init.method,'GET'); assert.equal(init.redirect,'error'); assert.equal(init.cache,'no-store');
    assert.equal(init.headers.Authorization,'Bearer disposable');
    const match = /^\/repos\/ubiquitousservices888-rgb\/BlindBoxAi-\/actions\/workflows\/(\d+)(\/runs)?$/.exec(parsed.pathname);
    assert.ok(match); const id = Number(match[1]); assert.ok(paths[id]);
    calls.push({id,runs:Boolean(match[2]),status:parsed.searchParams.get('status')});
    const changed = alter(calls.at(-1), calls);
    if (changed instanceof Response) return changed;
    return Response.json(changed ?? (match[2] ? {total_count:0,workflow_runs:[]} : {id,path:paths[id],state:'disabled_manually'}));
  }});
  return {verify,calls};
}
test('all exact legacy workflows must be manually disabled and have no unfinished runs',async()=>{
  const f=fixture(); assert.equal(await f.verify(),true); assert.equal(f.calls.length,42);
  for(const id of Object.keys(paths).map(Number)) assert.deepEqual(f.calls.filter(c=>c.id===id&&c.runs).map(c=>c.status),['queued','in_progress','waiting','pending','requested']);
});
test('active, automatically disabled, wrong-path or mismatched workflow is rejected',async()=>{
  for(const patch of [{state:'active'},{state:'disabled_inactivity'},{path:'.github/workflows/other.yml'},{id:99}]) {
    const f=fixture(c=>!c.runs?{id:c.id,path:paths[c.id],state:'disabled_manually',...patch}:undefined);
    assert.equal(await f.verify(),false); assert.equal(f.calls.length,1);
  }
});
test('unfinished, contradictory, or malformed run inventory is rejected',async()=>{
  for(const value of [{total_count:1,workflow_runs:[]},{total_count:0,workflow_runs:[{id:1}]},{workflow_runs:[]},{total_count:0,workflow_runs:null}]){
    const f=fixture(c=>c.runs?value:undefined); assert.equal(await f.verify(),false);
  }
});
test('re-enabled workflow, network denial and missing credentials fail closed',async()=>{
  const f=fixture((c,calls)=>!c.runs&&calls.length===37?{id:c.id,path:paths[c.id],state:'active'}:undefined); assert.equal(await f.verify(),false);
  assert.equal(await fixture(()=>new Response(null,{status:403})).verify(),false);
  assert.throws(()=>createLegacyWorkflowQuiescenceVerifier({token:''}));
});
test('a workflow re-enabled during another workflow inventory is denied',async()=>{
  const first=357788361, last=341546643;
  const f=fixture((c,calls)=>!c.runs&&c.id===first&&calls.some(x=>x.id===last&&x.runs)?{id:first,path:paths[first],state:'active'}:undefined);
  assert.equal(await f.verify(),false);
});
