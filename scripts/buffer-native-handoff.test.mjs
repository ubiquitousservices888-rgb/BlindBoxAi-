import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeHandoffCoordinator } from '../lib/buffer-native-handoff.mjs';
import { createNativeDraftTransport } from '../lib/buffer-native-draft-transport.mjs';
const run = 'rv-0123456789abcdef', youtubeId = 'a'.repeat(24), tiktokId = 'b'.repeat(24), organizationId = 'c'.repeat(24);
const candidate = { run, videoUrl: 'https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/test.mp4', vertical: 'pokemon_tcg', sizeBytes: 10 };
function fixture(service = 'youtube') {
  const destination = service === 'youtube' ? youtubeId : tiktokId;
  const reviewedInput = { channelId: destination, text: 'Reviewed caption', saveToDraft: true, needsApproval: false, mode: 'addToQueue', schedulingType: 'notification', assets: [{video:{url:candidate.videoUrl}}], metadata: service === 'youtube' ? {youtube:{title:'Reviewed title',categoryId:'27',madeForKids:false,isAiGenerated:true}} : {tiktok:{isAiGenerated:true}} };
  const record = {run,service,destination,organizationId,mediaSha:'d'.repeat(64),candidate:structuredClone(candidate),reviewedInput};
  const events = [], state = {fence:true,verified:true,closeFence:false,revokeBeforeSend:false,lateBinding:null,closeFenceDuringFinalBinding:false};
  const ledger = {claim:async()=>{},observe:async()=>{},confirm:async()=>{}};
  const transport = createNativeDraftTransport({token:'disposable',youtubeId,tiktokId,fetchImpl:async()=>{events.push('provider');return Response.json({data:{createPost:{post:{id:'draft-1'}}}});}});
  const handoff = createNativeHandoffCoordinator({ youtubeId,tiktokId,organizationId,ledger,transport,
    verifyLegacyFence:async()=>{events.push('fence');return state.fence;},
    readCandidate:async(...args)=>{events.push('queue');assert.deepEqual(args,[run]);return structuredClone(candidate);},
    readEvidence:async(...args)=>{events.push('evidence');assert.deepEqual(args,[{run,destination}]);return {payload:JSON.stringify(record)};},
    verifyChannelBinding:async args=>{events.push('channel');assert.deepEqual(args,{destination,channelId:destination});if(state.closeFenceDuringFinalBinding && events.filter(e=>e==='fence').length>=3)state.fence=false;return {verified:true,authorized:true,channelId:destination,organizationId,service,...(events.filter(e=>e==='fence').length>=3 ? state.lateBinding : null)};},
    verifyContentProvenance:async()=>{events.push('proof');if(!state.verified)throw Error('Invalid signature');return {verified:true,mediaSha:record.mediaSha,destination,service,organizationId,rightsCleared:true,attributionVerified:true,disclosuresVerified:true,platformLabelsVerified:true};},
    createMediaBudget:args=>{events.push('budget');assert.deepEqual(args,{videoUrl:candidate.videoUrl,sizeBytes:10,maxReads:2});return {fetchMedia:async()=>{}};},
    // Disposable coordinator contract only; the real ledger/claim and signed
    // verifier have their own tests. No external service is contacted.
    claimDraft:async args=>{events.push('claim-boundary');assert.equal(args.ledger,ledger);assert.equal(args.destination,destination);assert.equal(args.mediaSha,record.mediaSha);assert.deepEqual(args.input,record.reviewedInput);await args.verifyChannelBinding({destination,channelId:destination});await args.verifyContentProvenance();if(state.closeFence)state.fence=false;if(state.revokeBeforeSend)state.verified=false;await args.send(args.input);return {state:'AWAITING_OWNER',published:false};},
  });
  return {handoff,record,state,events,selector:{run,service}};
}
test('only a stored-record-derived exact primary selector reaches the draft claim boundary',async()=>{
  for(const service of ['youtube','tiktok']){const f=fixture(service);assert.deepEqual(await f.handoff(f.selector),{state:'AWAITING_OWNER',published:false});assert.deepEqual(f.events,['fence','queue','evidence','budget','claim-boundary','fence','channel','proof','fence','proof','channel','fence','provider']);}
});
test('legacy fence and invalid selectors stop before queue or provider access',async()=>{
  const f=fixture();f.state.fence=false;await assert.rejects(f.handoff(f.selector),/retirement/);assert.deepEqual(f.events,['fence']);
  for(const selector of [{...f.selector,approved:true},{run,service:'linkedin'},{run,service:['youtube']},{run:'wrong',service:'youtube'}]){const x=fixture();await assert.rejects(x.handoff(selector));assert.deepEqual(x.events,[]);}
});
test('mismatched signed record, malformed draft and unknown approval mode stop before claim',async()=>{
  for(const patch of [{destination:tiktokId},{organizationId:tiktokId},{mediaSha:'bad'},{candidate:{...candidate,sizeBytes:11}}]){const f=fixture();Object.assign(f.record,patch);await assert.rejects(f.handoff(f.selector));assert.equal(f.events.includes('claim-boundary'),false);}
  for(const patch of [{needsApproval:true},{saveToDraft:false},{mode:'shareNow'},{dueAt:'tomorrow'}]){const f=fixture();Object.assign(f.record.reviewedInput,patch);await assert.rejects(f.handoff(f.selector));assert.equal(f.events.includes('claim-boundary'),false);}
});
test('invalid provenance and a fence closing before provider send fail without publishing',async()=>{
  const f=fixture();f.state.verified=false;await assert.rejects(f.handoff(f.selector),/Invalid signature/);assert.equal(f.events.includes('provider'),false);
  const g=fixture();g.state.closeFence=true;await assert.rejects(g.handoff(g.selector),/retirement/);assert.equal(g.events.includes('provider'),false);
  const h=fixture();h.state.revokeBeforeSend=true;await assert.rejects(h.handoff(h.selector),/Invalid signature/);assert.equal(h.events.includes('provider'),false);
});

test('final fence cannot allow a stale channel binding to reach Buffer',async()=>{
  for(const service of ['youtube','tiktok']) {
    for(const patch of [{verified:false},{authorized:false},{channelId:'e'.repeat(24)},{organizationId:'e'.repeat(24)},{service:service==='youtube'?'tiktok':'youtube'}]) {
      const f=fixture(service);f.state.lateBinding=patch;
      await assert.rejects(f.handoff(f.selector),/destination binding changed/);
      assert.equal(f.events.includes('provider'),false);
    }
  }
});

test('legacy reactivation during final channel verification prevents the provider send',async()=>{
  for(const service of ['youtube','tiktok']) {
    const f=fixture(service);f.state.closeFenceDuringFinalBinding=true;
    await assert.rejects(f.handoff(f.selector),/retirement/);
    assert.equal(f.events.includes('provider'),false);
  }
});
