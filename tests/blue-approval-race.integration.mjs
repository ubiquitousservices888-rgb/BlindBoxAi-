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
const update = timestamp => `WITH updated AS (
  UPDATE public.review_video_queue SET status='approved', approved_at='${timestamp}'::timestamptz,
    approval_snapshot=(SELECT snapshot FROM public.blue_race_expected)
  WHERE research_run_id='rv-6666666666666666' AND status='ready_for_review'
  RETURNING research_run_id
) SELECT count(*) FROM updated;`;
const a = session('blue_race_a');
const b = session('blue_race_b');
try {
  a.proc.stdin.write(`BEGIN;\n${update('2026-11-28T00:00:00Z')}\nSELECT 'A_LOCKED';\n`);
  await until(() => a.stdout.includes('A_LOCKED'), 'session A never obtained the row lock');
  assert.equal(a.stdout.trim(), '1\nA_LOCKED', a.stderr);
  b.proc.stdin.end(`BEGIN;\n${update('2026-11-29T00:00:00Z')}\nCOMMIT;\n`);
  await until(() => query("SELECT count(*) FROM pg_stat_activity a JOIN pg_stat_activity b ON a.pid = ANY(pg_blocking_pids(b.pid)) WHERE a.application_name='blue_race_a' AND b.application_name='blue_race_b'") === '1', 'session B never demonstrably waited on session A');
  console.log('PASS session B blocked on session A row lock');
  a.proc.stdin.end('COMMIT;\n');
  await until(() => a.code !== undefined && b.code !== undefined, 'race sessions did not complete');
  assert.equal(await a.done, 0, a.stderr);
  assert.equal(await b.done, 0, b.stderr);
  assert.equal(b.stdout.trim(), '0', b.stderr);
  console.log('PASS concurrent second approval changed zero rows');
  assert.equal(query("SELECT count(*) FROM public.review_video_queue q CROSS JOIN public.blue_race_expected e WHERE q.research_run_id='rv-6666666666666666' AND q.status='approved' AND q.approval_snapshot=e.snapshot AND q.approved_at='2026-11-28T00:00:00Z'::timestamptz"), '1');
  console.log('PASS first approved snapshot and timestamp preserved');
} finally {
  for (const state of [a, b]) if (state.code === undefined) state.proc.kill();
}
