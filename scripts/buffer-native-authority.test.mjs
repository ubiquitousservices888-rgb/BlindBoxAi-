import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { createNativeSigningAuthority } from '../lib/buffer-native-authority.mjs';
const issuer = generateKeyPairSync('ed25519'), reviewer = generateKeyPairSync('ed25519'), stranger = generateKeyPairSync('ed25519');
const pin = createHash('sha256').update(issuer.publicKey.export({type:'spki',format:'der'})).digest('hex');
const run='rv-0123456789abcdef', destination='a'.repeat(24), organizationId='b'.repeat(24), mediaSha='c'.repeat(64), reviewerId='reviewer-01';
const videoUrl='https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/test.mp4';
const candidate={run,videoUrl,title:'Guide',vertical:'pokemon_tcg',sizeBytes:4};
const trackedCta='https://www.blindboxai.com/guides/test?campaign=bb-'+run+'&source=youtube';
const caption={caption:trackedCta+'\n#ad BlindBoxAI may earn a commission from qualifying purchases.',trackedCta,title:'Guide',campaignId:'bb-'+run,source:'youtube',landing:{qualifies:true}};
const reviewedInput={channelId:destination,text:caption.caption,saveToDraft:true,needsApproval:true,mode:'addToQueue',schedulingType:'notification',assets:[{video:{url:videoUrl}}],metadata:{youtube:{title:'Guide',categoryId:'27',madeForKids:false,isAiGenerated:false}}};
const decision={version:1,decision:'approved',reviewerId,run,destination,organizationId,mediaSha,service:'youtube',candidate,reviewedInput,reviewedAt:'2026-12-07T00:00:00Z',expiresAt:'2026-12-08T00:00:00Z',rightsRef:'rights/fixture',disclosureRef:'disclosure/fixture',attributionRef:'attribution/fixture',labelRef:'labels/fixture',rightsCleared:true,inVideoDisclosure:true,attributionVerified:true,commercialDisclosureVerified:true,platformLabelsVerified:true,aiGenerated:false};
const selector={run,destination};
function envelope(value=decision,key=reviewer.privateKey){const payload=JSON.stringify(value);return {reviewerId,revoked:false,payload,signature:sign(null,Buffer.from(payload),key).toString('base64url')};}
function config(patch={}) {return {privateKey:issuer.privateKey,expectedPublicKeySha256:pin,reviewerKeys:{[reviewerId]:reviewer.publicKey},readDecision:async()=>envelope(),readCandidate:async()=>candidate,buildCaption:()=>caption,verifyMedia:async()=>({sha256:mediaSha,sizeBytes:4}),now:()=>Date.parse('2026-12-07T12:00:00Z'),...patch};}
test('independent reviewer signature plus exact fresh media yields verifiable issuer envelope',async()=>{const result=await createNativeSigningAuthority(config())(selector);assert.equal(verify(null,Buffer.from(result.payload),issuer.publicKey,Buffer.from(result.signature,'base64url')),true);assert.equal(JSON.parse(result.payload).issuedAt,'2026-12-07T12:00:00.000Z');assert.equal(verify(null,Buffer.from(result.payload),reviewer.publicKey,Buffer.from(result.signature,'base64url')),false);});
test('wrong trust anchor and issuer self-review are refused',()=>{assert.throws(()=>createNativeSigningAuthority(config({expectedPublicKeySha256:'0'.repeat(64)})));assert.throws(()=>createNativeSigningAuthority(config({reviewerKeys:{[reviewerId]:issuer.publicKey}})));});
test('forged, revoked, expired, mismatched or incomplete reviewer decisions cannot issue',async()=>{for(const e of [null,envelope(decision,stranger.privateKey),{...envelope(),revoked:true},{...envelope(),payload:envelope().payload+' '},...['rightsCleared','inVideoDisclosure','commercialDisclosureVerified','platformLabelsVerified','attributionVerified'].map(k=>envelope({...decision,[k]:false})),envelope({...decision,destination:organizationId}),envelope({...decision,rightsRef:''}),envelope({...decision,expiresAt:decision.reviewedAt})])await assert.rejects(createNativeSigningAuthority(config({readDecision:async()=>e}))(selector));});
test('changed queue, caption, media or scheduled draft cannot issue',async()=>{for(const patch of [{readCandidate:async()=>({...candidate,title:'Changed'})},{buildCaption:()=>({...caption,campaignId:'wrong'})},{verifyMedia:async()=>({sha256:'0'.repeat(64),sizeBytes:4})},{verifyMedia:async()=>({sha256:mediaSha,sizeBytes:5})},{readDecision:async()=>envelope({...decision,reviewedInput:{...reviewedInput,dueAt:'tomorrow'}})}])await assert.rejects(createNativeSigningAuthority(config(patch))(selector));});
test('revocation or queue change during media verification prevents issuance',async()=>{let reads=0;await assert.rejects(createNativeSigningAuthority(config({readDecision:async()=>({...envelope(),revoked:++reads>1})}))(selector));reads=0;await assert.rejects(createNativeSigningAuthority(config({readCandidate:async()=>({...candidate,title:++reads>1?'Changed':'Guide'})}))(selector));});

test('issuer refuses missing, nonnumeric or unexpected provider metadata', async () => {
  const valid = reviewedInput.metadata.youtube;
  for (const invalid of [
    { title: valid.title, madeForKids: false, isAiGenerated: false },
    { ...valid, categoryId: 27 }, { ...valid, categoryId: 'invalid' },
    { ...valid, privacy: 'private' }, { ...valid, extra: true },
  ]) {
    const input = { ...reviewedInput, metadata: { youtube: invalid } };
    await assert.rejects(createNativeSigningAuthority(config({ readDecision: async () => envelope({ ...decision, reviewedInput: input }) }))(selector), /denied/);
  }
  const extraService = { ...reviewedInput, metadata: { ...reviewedInput.metadata, tiktok: { isAiGenerated: false } } };
  await assert.rejects(createNativeSigningAuthority(config({ readDecision: async () => envelope({ ...decision, reviewedInput: extraService }) }))(selector), /denied/);
});
test('issuer accepts exact TikTok metadata and rejects unreviewed extra keys', async () => {
  const ttCta = trackedCta.replace('source=youtube', 'source=tiktok');
  const ttCaption = { ...caption, source: 'tiktok', trackedCta: ttCta, caption: caption.caption.replace(trackedCta, ttCta) };
  const input = { ...reviewedInput, text: ttCaption.caption, metadata: { tiktok: { isAiGenerated: false } } };
  const tt = { ...decision, service: 'tiktok', reviewedInput: input };
  const issue = value => createNativeSigningAuthority(config({ buildCaption: () => ttCaption, readDecision: async () => envelope(value) }))(selector);
  assert.equal(JSON.parse((await issue(tt)).payload).service, 'tiktok');
  await assert.rejects(issue({ ...tt, reviewedInput: { ...input, metadata: { tiktok: { isAiGenerated: false, privacy: 'private' } } } }), /denied/);
});

test('issuer refuses even a signed plain draft without a required approval request', async () => {
  const readDecision = async () => envelope({ ...decision, reviewedInput: { ...reviewedInput, needsApproval: false } });
  await assert.rejects(createNativeSigningAuthority(config({ readDecision }))(selector), /denied/);
});
