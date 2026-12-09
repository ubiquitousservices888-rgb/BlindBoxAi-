import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

// Only a new disposable local socket cluster; never a hosted connection.
test('native evidence storage enforces separate writers and monotonic revocation', () => {
  const bin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim();
  const root = mkdtempSync('/tmp/bb-evidence-pg-');
  const data = join(root, 'data'), socket = join(root, 'socket'), admin = 'bb_disposable_admin';
  const options = { env: { PATH: process.env.PATH, HOME: root, LANG: 'C' }, encoding: 'utf8', timeout: 15000, stdio: ['pipe', 'pipe', 'pipe'] };
  const run = (name, args) => execFileSync(join(bin, name), args, options);
  const flags = ['-X', '-w', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-h', socket, '-p', '5432', '-U', admin, '-d', 'postgres'];
  const sql = statement => run('psql', [...flags, '-c', statement]).trim();
  const review = 'blindboxai_native_review_writer', issuer = 'blindboxai_native_clearance_writer';
  const decisionTable = 'public.buffer_native_review_decisions', clearanceTable = 'public.buffer_native_clearances';
  const a = 'rv-0123456789abcdef', b = 'rv-fedcba9876543210', dest = 'a'.repeat(24), sig = 'x'.repeat(86);
  const decision = id => `insert into ${decisionTable} (run_id,destination_id,reviewer_id,payload,signature) values ('${id}','${dest}','reviewer-01','{}','${sig}')`;
  const clearance = id => `insert into ${clearanceTable} (run_id,destination_id,payload,signature) values ('${id}','${dest}','{}','${sig}')`;
  const as = (role, statement) => sql(`set role ${role}; ${statement}`);
  const denied = (role, statement) => assert.throws(() => as(role, statement), error => /42501/.test(String(error.stderr)), `${role} must be denied: ${statement}`);
  let started = false;
  try {
    mkdirSync(socket, { mode: 0o700 });
    run('initdb', ['-D', data, '-U', admin, '-A', 'trust', '--no-locale']);
    run('pg_ctl', ['-D', data, '-l', join(root, 'postgres.log'), '-o', `-k ${socket} -c listen_addresses='' -p 5432`, '-w', 'start']);
    started = true;
    sql('create role anon; create role authenticated; create role service_role bypassrls;');
    run('psql', [...flags, '-f', fileURLToPath(new URL('../tests/fixtures/buffer-native-governed-schema.sql', import.meta.url))]);
    for (const role of ['anon', 'authenticated']) for (const table of [decisionTable, clearanceTable]) {
      denied(role, `select * from ${table}`);
      denied(role, `delete from ${table}`);
      denied(role, `update ${table} set payload='changed'`);
    }
    for (const role of ['anon', 'authenticated', 'service_role']) {
      denied(role, decision(a));
      denied(role, clearance(a));
    }
    denied('service_role', `update ${decisionTable} set revoked_at=now()`);
    denied('service_role', `delete from ${clearanceTable}`);
    denied(review, clearance(a));
    denied(issuer, decision(a));
    assert.throws(() => as(issuer, clearance(a)), error => /42501|23503/.test(String(error.stderr)));
    as(review, decision(a));
    as(review, decision(b));
    assert.equal(as('service_role', `select count(*) from ${decisionTable}`), '2');
    denied(review, `update ${decisionTable} set payload='changed'`);
    denied(review, `delete from ${decisionTable}`);
    denied(issuer, `update ${decisionTable} set revoked_at=now()`);
    as(issuer, clearance(a));
    assert.equal(as('service_role', `select count(*) from ${clearanceTable}`), '1');
    denied(issuer, `update ${clearanceTable} set payload='changed'`);
    denied(issuer, `delete from ${clearanceTable}`);
    assert.throws(() => as(issuer, clearance(a)), error => /23505/.test(String(error.stderr)));
    as(review, `update ${decisionTable} set revoked_at=now() where run_id='${a}'`);
    as(review, `update ${decisionTable} set revoked_at=now() where run_id='${b}'`);
    assert.equal(as('service_role', `select count(*) from ${decisionTable} where revoked_at is not null`), '2');
    assert.equal(as(review, `update ${decisionTable} set revoked_at=null where run_id='${a}' returning run_id`), '');
    assert.throws(() => sql(`update ${decisionTable} set revoked_at=null where run_id='${a}'`), error => /immutable_native_review_decision/.test(String(error.stderr)));
    assert.throws(() => as(issuer, clearance(b)), error => /42501/.test(String(error.stderr)));
    assert.equal(as('service_role', `select count(*) from ${decisionTable} where revoked_at is not null`), '2');
    assert.equal(as('service_role', `select count(*) from ${clearanceTable}`), '1');
  } finally {
    try { if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']); }
    finally { rmSync(root, { recursive: true, force: true }); }
  }
});
