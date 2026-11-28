import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

// Only the disposable CI service; no live connection parameters are accepted.
const args = ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'blindboxai_blue_disposable'];
const env = { PATH: process.env.PATH, PGPASSWORD: process.env.PGPASSWORD, LC_ALL: 'C' };
function query(sql) {
  const p = spawnSync('psql', [...args, '-c', sql], { env, encoding: 'utf8', timeout: 5000 });
  assert.equal(p.status, 0, p.stderr || String(p.error || 'psql failed'));
  return p.stdout.trim();
}
function session(name) {
  const proc = spawn('psql', args, { env: { ...env, PGAPPNAME: name }, stdio: ['pipe', 'pipe', 'pipe'] });
  const state = { proc, stdout: '', stderr: '', code: undefined };
  proc.stdout.setEncoding('utf8').on('data', chunk => { state.stdout += chunk; });
  proc.stderr.setEncoding('utf8').on('data', chunk => { state.stderr += chunk; });
  proc.on('error', error => { state.stderr += String(error); });
  proc.stdin.on('error', error => { state.stderr += String(error); });
  state.done = new Promise(resolve => proc.on('close', code => { state.code = code; resolve(code); }));
  return state;
}
async function until(condition, description) {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await sleep(100);
  }
  assert.fail(description);
}
assert.equal(query('SELECT current_database()'), 'blindboxai_blue_disposable');
const run = 'rv-6666666666666666';
const lease = query(`SELECT publishing_at::text FROM public.review_video_queue WHERE research_run_id='${run}'`);
assert.ok(lease && !lease.includes("'"));
const reserve = (channel, token = lease) => `SELECT public.reserve_blue_provider_attempt('${run}','${channel}','${token}'::timestamptz);`;
const a = session('blue_attempt_a');
const b = session('blue_attempt_b');
let fakeCreates = 0;
try {
  // Both workers observed the same empty provider lookup. Only a successful
  // committed reservation permits the simulated create, never a mere lookup.
  a.proc.stdin.write(`BEGIN;\nSET LOCAL ROLE service_role;\n${reserve('youtube')}\nSELECT 'A_LOCKED';\n`);
  await until(() => a.stdout.includes('A_LOCKED'), 'session A did not reserve');
  assert.equal(a.stdout.trim(), 't\nA_LOCKED', a.stderr);
  b.proc.stdin.end(`BEGIN;\nSET LOCAL ROLE service_role;\n${reserve('youtube')}\nCOMMIT;\n`);
  await until(() => query("SELECT count(*) FROM pg_stat_activity a JOIN pg_stat_activity b ON a.pid=ANY(pg_blocking_pids(b.pid)) WHERE a.application_name='blue_attempt_a' AND b.application_name='blue_attempt_b'") === '1', 'session B did not wait');
  a.proc.stdin.end('COMMIT;\n');
  await until(() => a.code !== undefined && b.code !== undefined, 'attempt sessions did not complete');
  assert.equal(await a.done, 0, a.stderr);
  assert.equal(await b.done, 0, b.stderr);
  if (a.stdout.trim().startsWith('t')) fakeCreates++;
  if (b.stdout.trim() === 't') fakeCreates++;
  assert.equal(b.stdout.trim(), 'f');
  assert.equal(fakeCreates, 1);
  console.log('PASS competing empty lookups permit exactly one simulated create');
} finally {
  for (const state of [a,b]) if (state.code === undefined) state.proc.kill();
}
assert.equal(query(reserve('youtube')), 'f');
console.log('PASS lost reservation response cannot grant another create');
assert.equal(query(reserve('tiktok','2000-01-01T00:00:00Z')), 'f');
console.log('PASS wrong lease cannot reserve another channel');
function refused(sql, message) {
  const p = spawnSync('psql', [...args, '-c', sql], { env, encoding: 'utf8', timeout: 5000 });
  assert.notEqual(p.status, 0);
  assert.ok(p.stderr.includes(`ERROR:  ${message}\n`), p.stderr);
}
refused(`UPDATE public.review_video_queue SET status='approved' WHERE research_run_id='${run}'`, 'unresolved provider attempt requires reconciliation');
console.log('PASS ambiguous create cannot reopen approved');
refused(`UPDATE public.review_video_queue SET publishing_at=clock_timestamp() WHERE research_run_id='${run}'`, 'publishing lease cannot be reclaimed');
console.log('PASS held lease cannot be replaced');
refused(`UPDATE public.blue_provider_attempt SET attempted_at=clock_timestamp() WHERE research_run_id='${run}'`, 'provider attempt evidence is immutable');
console.log('PASS reservation evidence cannot be overwritten');
// Synthetic accepted receipt permits continuing the other channel; this does
// not establish provider receipt authenticity or public player availability.
query(`UPDATE public.review_video_queue SET buffer_post_ids='{"youtube":"fixture-accepted"}' WHERE research_run_id='${run}'`);
assert.equal(query(reserve('youtube')), 'f');
refused(`UPDATE public.review_video_queue SET buffer_post_ids='{}' WHERE research_run_id='${run}'`, 'accepted receipt evidence is immutable');
console.log('PASS accepted receipt cannot be erased');
query(`UPDATE public.review_video_queue SET status='approved',publishing_at=NULL WHERE research_run_id='${run}'`);
query(`UPDATE public.review_video_queue SET status='publishing',publishing_at=clock_timestamp() WHERE research_run_id='${run}'`);
const nextLease = query(`SELECT publishing_at::text FROM public.review_video_queue WHERE research_run_id='${run}'`);
assert.equal(query(reserve('tiktok')), 'f');
assert.equal(query(reserve('youtube',nextLease)), 'f');
assert.equal(query(reserve('tiktok',nextLease)), 't');
assert.equal(query(reserve('tiktok',nextLease)), 'f');
console.log('PASS YouTube receipt does not block first TikTok reservation');
refused(`UPDATE public.review_video_queue SET status='failed' WHERE research_run_id='${run}'`, 'invalid publishing exit');
query(`UPDATE public.review_video_queue SET status='needs_reconciliation',publishing_at=NULL WHERE research_run_id='${run}'`);
assert.equal(query(reserve('tiktok')), 'f');
refused(`UPDATE public.review_video_queue SET status='approved' WHERE research_run_id='${run}'`, 'reconciliation cannot reenter normal publishing');
console.log('PASS ambiguous TikTok attempt is quarantined from normal claims');
// Separate synthetic row with an old lease that has not been revoked.
const stale = 'rv-7777777777777777';
query(`INSERT INTO public.review_video_queue(research_run_id,video_url,title,vertical,status,media_sha256) VALUES ('${stale}','https://example.invalid/stale.mp4','Reviewed title','other_collectible','ready_for_review',repeat('d',64))`);
query(`UPDATE public.review_video_queue SET status='approved',approved_at=now(),approval_snapshot=(SELECT jsonb_set(jsonb_set(jsonb_set(snapshot,'{research_run_id}',to_jsonb('${stale}'::text)),'{video_url}',to_jsonb('https://example.invalid/stale.mp4'::text)),'{media_sha256}',to_jsonb(repeat('d',64))) FROM public.blue_race_expected) WHERE research_run_id='${stale}'`);
query(`UPDATE public.review_video_queue SET status='publishing',publishing_at=clock_timestamp()-interval '46 minutes' WHERE research_run_id='${stale}'`);
assert.equal(query(`SELECT public.reserve_blue_provider_attempt('${stale}','youtube',publishing_at) FROM public.review_video_queue WHERE research_run_id='${stale}'`), 't');
refused(`UPDATE public.review_video_queue SET publishing_at=clock_timestamp() WHERE research_run_id='${stale}'`, 'publishing lease cannot be reclaimed');
query(`UPDATE public.review_video_queue SET buffer_post_ids='{"youtube":"slow-y","tiktok":"slow-t"}' WHERE research_run_id='${stale}'`);
refused(`UPDATE public.review_video_queue SET status='published' WHERE research_run_id='${stale}'`, 'every approved channel needs a verified receipt before published');
query(`SET ROLE blue_receipt_verifier; INSERT INTO public.blue_publication_receipt
SELECT research_run_id,c.channel,buffer_post_ids->>c.channel,c.url,'public_player',now(),
 encode(sha256(convert_to(approval_snapshot::text,'UTF8')),'hex'),
 encode(sha256(convert_to(approval_snapshot->'channels'->c.channel->>'caption','UTF8')),'hex'),media_sha256
FROM public.review_video_queue CROSS JOIN (VALUES ('youtube','https://www.youtube.com/shorts/slowY'),('tiktok','https://www.tiktok.com/@fixture/video/654321')) AS c(channel,url)
WHERE research_run_id='${stale}'`);
query(`UPDATE public.review_video_queue SET status='published' WHERE research_run_id='${stale}'`);
assert.equal(query(`SELECT status FROM public.review_video_queue WHERE research_run_id='${stale}'`), 'published');
console.log('PASS old unreclaimed lease can complete with both synthetic verified receipts');
for (const role of ['anon','authenticated']) {
  assert.equal(query(`SELECT has_function_privilege('${role}','public.reserve_blue_provider_attempt(text,text,timestamptz)','EXECUTE')`), 'f');
  for (const table of ['blue_provider_attempt','blue_publication_receipt']) {
    for (const privilege of ['SELECT','INSERT','UPDATE','DELETE']) assert.equal(query(`SELECT has_table_privilege('${role}','public.${table}','${privilege}')`), 'f');
  }
  refused(`SET ROLE ${role}; ${reserve('youtube')}`, 'permission denied for function reserve_blue_provider_attempt');
  refused(`SET ROLE ${role}; INSERT INTO public.blue_provider_attempt(research_run_id,channel,lease_token) VALUES ('${run}','youtube','${lease}')`, 'permission denied for table blue_provider_attempt');
}
assert.equal(query("SELECT rolbypassrls FROM pg_roles WHERE rolname='service_role'"), 't');
assert.equal(query("SELECT has_table_privilege('service_role','public.blue_publication_receipt','INSERT')"), 'f');
refused(`SET ROLE service_role; INSERT INTO public.blue_publication_receipt VALUES ('${run}','youtube','fake','https://www.youtube.com/shorts/fake','public_player',now(),repeat('a',64),repeat('a',64),repeat('a',64))`, 'permission denied for table blue_publication_receipt');
console.log('PASS client roles cannot reserve or write proof; publisher cannot insert verified proof');
