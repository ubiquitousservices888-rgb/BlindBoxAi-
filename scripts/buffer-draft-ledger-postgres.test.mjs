import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

// A fresh private Unix-socket cluster, never a configured or hosted database.
test('independent PostgreSQL transactions serialize native draft claims', async () => {
  const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  const root = mkdtempSync('/tmp/bb-draft-pg-');
  const data = join(root, 'data');
  const socket = join(root, 'socket');
  const admin = 'bb_disposable_admin';
  const env = { PATH: process.env.PATH, HOME: root, LANG: 'C' };
  const options = { env, encoding: 'utf8', timeout: 15000, stdio: ['pipe', 'pipe', 'pipe'] };
  const run = (name, args) => execFileSync(join(bin, name), args, options);
  const flags = ['-X', '-w', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose',
    '-h', socket, '-p', '5432', '-U', admin, '-d', 'postgres'];
  const sql = statement => run('psql', [...flags, '-c', statement]).trim();
  const clients = [];
  let started = false;
  function session(applicationName) {
    const child = spawn(join(bin, 'psql'), flags, { env: { ...env, PGAPPNAME: applicationName }, stdio: ['pipe', 'pipe', 'pipe'] });
    clients.push(child);
    let out = '', err = '';
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { err += chunk; });
    child.stdin.on('error', () => {});
    const done = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve(out.trim()) : reject(new Error(`psql ${applicationName} exited ${code}: ${err}`)));
    });
    done.catch(() => {});
    return { child, done };
  }
  async function until(statement, message) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (sql(statement) === '1') return;
      await delay(50);
    }
    assert.fail(message);
  }
  try {
    mkdirSync(socket, { mode: 0o700 });
    run('initdb', ['-D', data, '-U', admin, '-A', 'trust', '--no-locale']);
    run('pg_ctl', ['-D', data, '-l', join(root, 'postgres.log'), '-o', `-k ${socket} -c listen_addresses='' -p 5432`, '-w', 'start']);
    started = true;
    sql('create role anon; create role authenticated; create role service_role bypassrls;');
    run('psql', [...flags, '-f', fileURLToPath(new URL('../tests/fixtures/buffer-native-governed-schema.sql', import.meta.url))]);
    const key = 'a'.repeat(64), winner = 'b'.repeat(64), loser = 'c'.repeat(64);
    const cap = '1'.repeat(64), otherCap = '2'.repeat(64), otherKey = 'd'.repeat(64);
    const digest = value => createHash('sha256').update(value).digest('hex');
    const header = value => `set request.headers = '${JSON.stringify({'x-blindbox-claim-capability': value})}';`;
    const insert = (identity, capability = cap, target = key) => `insert into public.buffer_native_draft_claims (claim_key,identity,capability_hash) values ('${target}','${identity}','${digest(capability)}') on conflict (claim_key) do nothing returning claim_key;`;
    const first = session('bb_claim_first');
    first.child.stdin.write(`begin; set local role blindboxai_native_claim_writer; ${header(cap)} ${insert(winner)}\n`);
    await until("select count(*) from pg_stat_activity where application_name='bb_claim_first' and state='idle in transaction'", 'first insert never held an open transaction');
    const second = session('bb_claim_second');
    second.child.stdin.end(`begin; set local role blindboxai_native_claim_writer; ${header(otherCap)} ${insert(loser, otherCap)} commit;\n`);
    await until("select count(*) from pg_stat_activity a join pg_stat_activity b on a.pid = any(pg_blocking_pids(b.pid)) where a.application_name='bb_claim_first' and b.application_name='bb_claim_second' and b.wait_event_type='Lock'", 'second connection never contended for the first claim');
    first.child.stdin.end('commit;\n');
    const result = await Promise.race([Promise.all([first.done, second.done]), delay(10000, null, { ref: false }).then(() => { throw new Error('claim transactions did not finish'); })]);
    assert.deepEqual(result, [key, '']);
    assert.equal(sql('select count(*) from public.buffer_native_draft_claims'), '1');
    assert.equal(sql('select identity from public.buffer_native_draft_claims'), winner);
    for (const role of ['anon', 'authenticated']) {
      for (const statement of [
        'select * from public.buffer_native_draft_claims',
        `insert into public.buffer_native_draft_claims (claim_key,identity) values ('${'d'.repeat(64)}','${winner}')`,
        `update public.buffer_native_draft_claims set observed_post_id='forbidden' where claim_key='${key}'`,
        `delete from public.buffer_native_draft_claims where claim_key='${key}'`,
      ]) {
        assert.throws(() => sql(`set role ${role}; ${statement}`), error => /42501/.test(String(error.stderr)), `${role} must lack privileges for ${statement}`);
      }
    }
    assert.equal(sql('select count(*) from public.buffer_native_draft_claims'), '1');
    assert.equal(sql('select identity || \'|\' || coalesce(observed_post_id,\'NULL\') || \'|\' || confirmed::text from public.buffer_native_draft_claims'), `${winner}|NULL|false`);
    assert.equal(sql("select count(*) from pg_roles where rolname='blindboxai_native_claim_writer' and not rolcanlogin and not rolsuper and not rolbypassrls and not rolcreaterole and not rolcreatedb"), '1');
    for (const role of ['service_role', 'blindboxai_native_review_writer', 'blindboxai_native_clearance_writer']) {
      assert.equal(sql(`select pg_has_role('${role}', 'blindboxai_native_claim_writer', 'MEMBER')`), 'f');
      for (const statement of [
        insert(loser),
        `update public.buffer_native_draft_claims set observed_post_id='forbidden' where claim_key='${key}'`,
        `update public.buffer_native_draft_claims set confirmed=true where claim_key='${key}'`,
        `delete from public.buffer_native_draft_claims where claim_key='${key}'`,
      ]) assert.throws(() => sql(`set role ${role}; ${statement}`), error => /42501/.test(String(error.stderr)), `${role} must lack mutation privileges`);
    }
    assert.equal(sql('set role service_role; select count(*) from public.buffer_native_draft_claims'), '1');
    const writerSql = (statement, capability = cap) => sql(`set role blindboxai_native_claim_writer; ${header(capability)} ${statement}`);
    assert.equal(writerSql(insert(loser, otherCap, otherKey), otherCap), otherKey);
    assert.equal(writerSql('select claim_key from public.buffer_native_draft_claims'), key);
    assert.equal(writerSql(`update public.buffer_native_draft_claims set observed_post_id='forbidden' where claim_key='${otherKey}' returning claim_key`), '');
    assert.equal(writerSql("update public.buffer_native_draft_claims set observed_post_id='forbidden' returning claim_key", '3'.repeat(64)), '');
    assert.equal(sql("set role blindboxai_native_claim_writer; set request.headers='{}'; select claim_key from public.buffer_native_draft_claims"), '');
    for (const role of ['blindboxai_native_claim_writer','service_role']) assert.throws(() => sql(`set role ${role}; select capability_hash from public.buffer_native_draft_claims`), error => /42501/.test(String(error.stderr)));
    const checkpoint = `select coalesce(observed_post_id,'NULL') || '|' || confirmed::text from public.buffer_native_draft_claims where claim_key='${key}'`;
    assert.throws(() => writerSql(`update public.buffer_native_draft_claims set observed_post_id='post_1', confirmed=true where claim_key='${key}'`),
      error => /native_draft_receipt_checkpoint_required/.test(String(error.stderr)));
    assert.equal(sql(checkpoint), 'NULL|false');
    assert.equal(writerSql("update public.buffer_native_draft_claims set observed_post_id='post_1' returning claim_key"), key);
    assert.equal(writerSql("select coalesce(observed_post_id,'NULL') from public.buffer_native_draft_claims", otherCap), 'NULL');
    assert.equal(writerSql(`update public.buffer_native_draft_claims set confirmed=true where claim_key='${key}' returning claim_key`, otherCap), '');
    assert.equal(sql(checkpoint), 'post_1|false');
    writerSql(`update public.buffer_native_draft_claims set confirmed=true where claim_key='${key}'`);
    assert.equal(sql(checkpoint), 'post_1|true');
    assert.equal(writerSql(`update public.buffer_native_draft_claims set confirmed=false where claim_key='${key}' returning claim_key`), '');
    assert.equal(sql(checkpoint), 'post_1|true');
  } finally {
    for (const child of clients) if (child.exitCode === null) child.kill();
    try {
      if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    } finally { rmSync(root, { recursive: true, force: true }); }
  }
});
