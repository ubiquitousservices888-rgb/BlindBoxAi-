import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
// Diagnostic baseline only: passing means the historical defect was reproduced.
// Not a release gate. No network, credentials, provider calls, or live queue writes.
// Run with REVIEW_BASELINE_SOURCE pointing to the historical source or pinned excerpts.
// Historical source: 8a2e496b35250b99f1fa16cfaf76a42529e3282b.
assert.ok(process.env.REVIEW_BASELINE_SOURCE, 'REVIEW_BASELINE_SOURCE must name the pinned historical source');
const source = readFileSync(process.env.REVIEW_BASELINE_SOURCE, 'utf8');
const hashes = Object.freeze({ stage: 'a9630f6ad3f50abd49e8a833e5c99f720b6b96788de1a8303a83dd0abf185623', approve: 'bef52faad81d63b13d51c5c17aa516ce287fb03ad5a4d469403424d013308ec2' });
function extract(name, next) {
  const start = source.indexOf(`async function ${name}(`);
  const end = source.indexOf(`async function ${next}(`, start);
  assert.ok(start >= 0 && end > start);
  const excerpt = source.slice(start, end);
  assert.equal(createHash('sha256').update(excerpt).digest('hex'), hashes[name], `historical ${name} source mismatch`);
  return excerpt.replace('(req: Request, body: any)', '(req, body)');
}
function fixture(rows = []) {
  const db = { from(table) {
    assert.equal(table, 'review_video_queue');
    let patch, filters = [], inserted;
    const q = {
      update(p) { patch = p; return q; },
      eq(k,v) { filters.push([k,v]); return q; },
      upsert(p, options) { assert.equal(options.onConflict,'research_run_id'); inserted = p; return q; },
      select() {
        if (inserted) {
          if (rows.some(r => r.research_run_id === inserted.research_run_id)) return Promise.resolve({data:[],error:null});
          rows.push({...inserted}); return Promise.resolve({data:[{research_run_id:inserted.research_run_id}],error:null});
        }
        return q;
      },
      async maybeSingle() {
        const match = rows.filter(r => filters.every(([k,v]) => r[k]===v));
        if (match.length > 1) return {data:null,error:new Error('multiple rows')};
        if (match.length && patch) Object.assign(match[0],patch);
        return {data:match.length ? {...match[0]} : null,error:null};
      }
    };
    return q;
  }};
  const context = vm.createContext({db, createHash, ownerControlAuthorized:async req=>req.authorized, stagingAuthorized:async req=>req.authorized, json:(body,status=200)=>({body,status}), safeHttps:v=>{try{const u=new URL(v);return u.protocol==='https:'?u.toString():null}catch{return null}}, clean:(v,max)=>String(v??'').trim().slice(0,max), verticalFor:()=> 'other_collectible'});
  vm.runInContext(extract('approve','reject')+'\n'+extract('stage','listReady'),context);
  return {rows, approve:context.approve, stage:context.stage};
}
const url='https://example.invalid/a.mp4';
const row=()=>({research_run_id:'rv-0123456789abcdef',video_url:url,title:'Original title',vertical:'other_collectible',status:'ready_for_review'});
const owner={authorized:true};
const media={title:'Example',sizeBytes:100,durationSeconds:5,width:1080,height:1920};
test('baseline: unauthorized approval is correctly blocked',async()=>{const f=fixture([row()]);assert.equal((await f.approve({}, {videoUrl:url})).status,401);assert.equal(f.rows[0].status,'ready_for_review')});
test('baseline reproduces defect: URL-only approval succeeds without snapshot',async()=>{const f=fixture([row()]);const res=await f.approve(owner,{videoUrl:url});assert.equal(res.status,200);assert.equal(f.rows[0].status,'approved');assert.equal(f.rows[0].approval_snapshot,undefined)});
test('baseline reproduces defect: changed title passes stale approval',async()=>{const r=row();r.title='Changed title';const f=fixture([r]);const res=await f.approve(owner,{videoUrl:url,reviewedTitle:'Original title',researchRunId:r.research_run_id});assert.equal(res.status,200);assert.equal(f.rows[0].title,'Changed title')});
test('baseline reproduces defect: changed audience on retry accepted idempotently',async()=>{const f=fixture([row()]);await f.approve(owner,{videoUrl:url,youtubeAudience:'not_made_for_kids'});const res=await f.approve(owner,{videoUrl:url,youtubeAudience:'made_for_kids'});assert.equal(res.status,200);assert.equal(res.body.idempotent,true)});
test('baseline reproduces defect: same fingerprint, distinct URLs stage distinct rows',async()=>{const f=fixture();const fingerprint='a'.repeat(64);const a=await f.stage(owner,{...media,videoUrl:url,mediaSha256:fingerprint});const b=await f.stage(owner,{...media,videoUrl:'https://example.invalid/b.mp4',mediaSha256:fingerprint});assert.equal(a.status,200);assert.equal(b.status,200);assert.notEqual(a.body.researchRunId,b.body.researchRunId);assert.equal(f.rows.length,2)});
