import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Disposable PostgreSQL only. No network, project credentials or hosted changes.
test('native draft ledger SQL enforces atomic insert, role separation and immutable receipt', async () => {
  const db = new PGlite();
  const key = 'a'.repeat(64), identity = 'b'.repeat(64), otherKey = 'd'.repeat(64), otherIdentity = 'e'.repeat(64);
  const cap = '1'.repeat(64), otherCap = '2'.repeat(64);
  const digest = value => createHash('sha256').update(value).digest('hex');
  const header = value => db.exec(`set request.headers = '${JSON.stringify({'x-blindbox-claim-capability': value})}'`);
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    const migration = await readFile(new URL('../supabase/governed/20261215131615_native_buffer_governed_ledger.sql', import.meta.url));
    assert.equal(createHash('sha256').update(migration).digest('hex'),
      '9a9e4de11021f36833cee77ec4528b6563e125d199871a6bc1684a20e2162759');
    assert.deepEqual(migration, await readFile(new URL('../tests/fixtures/buffer-native-governed-schema.sql', import.meta.url)));
    const fixture = await readFile(new URL('../tests/fixtures/buffer-native-draft-ledger.sql', import.meta.url));
    const evidence = await readFile(new URL('../tests/fixtures/buffer-native-evidence-store.sql', import.meta.url));
    assert.deepEqual(migration, Buffer.concat([fixture, Buffer.from('\n'), evidence]), 'migration must match both reviewed SQL fixtures byte for byte');
    await db.exec(migration.toString('utf8'));
    await db.exec('set role blindboxai_native_claim_writer');
    const claim = 'insert into public.buffer_native_draft_claims (claim_key,identity,capability_hash) values ($1,$2,$3) on conflict (claim_key) do nothing returning claim_key';
    await assert.rejects(db.query(claim, [key, identity, digest(cap)]));
    await header(cap);
    assert.equal((await db.query(claim, [key, identity, digest(cap)])).rows.length, 1);
    await header(otherCap);
    assert.equal((await db.query(claim, [key, 'c'.repeat(64), digest(otherCap)])).rows.length, 0);
    assert.equal((await db.query(claim, [otherKey, otherIdentity, digest(otherCap)])).rows.length, 1);
    await header(cap);
    await assert.rejects(db.query('select capability_hash from public.buffer_native_draft_claims'));
    assert.deepEqual((await db.query('select claim_key from public.buffer_native_draft_claims')).rows, [{ claim_key: key }]);
    assert.equal((await db.query('update public.buffer_native_draft_claims set observed_post_id=$1 where claim_key=$2 returning claim_key', ['forbidden', otherKey])).rows.length, 0);
    await header('3'.repeat(64));
    assert.equal((await db.query('update public.buffer_native_draft_claims set observed_post_id=$1 returning claim_key', ['forbidden'])).rows.length, 0);
    await db.exec("set request.headers = '{}'");
    assert.equal((await db.query('select claim_key from public.buffer_native_draft_claims')).rows.length, 0);
    await header(cap);
    await assert.rejects(db.query('update public.buffer_native_draft_claims set confirmed=true where claim_key=$1', [key]));
    await assert.rejects(db.query('update public.buffer_native_draft_claims set observed_post_id=$1, confirmed=true where claim_key=$2', ['post_1', key]), /native_draft_receipt_checkpoint_required/);
    assert.deepEqual((await db.query('select observed_post_id,confirmed from public.buffer_native_draft_claims')).rows,
      [{ observed_post_id: null, confirmed: false }]);
    assert.deepEqual((await db.query('update public.buffer_native_draft_claims set observed_post_id=$1 returning claim_key', ['post_1'])).rows, [{ claim_key: key }]);
    await header(otherCap);
    assert.deepEqual((await db.query('select observed_post_id,confirmed from public.buffer_native_draft_claims')).rows, [{ observed_post_id: null, confirmed: false }]);
    assert.equal((await db.query('update public.buffer_native_draft_claims set confirmed=true where claim_key=$1 returning claim_key', [key])).rows.length, 0);
    await header(cap);
    await assert.rejects(db.query('update public.buffer_native_draft_claims set observed_post_id=$1 where claim_key=$2', ['post_2', key]));
    await assert.rejects(db.query('update public.buffer_native_draft_claims set identity=$1 where claim_key=$2', ['c'.repeat(64), key]));
    await db.query('update public.buffer_native_draft_claims set confirmed=true where claim_key=$1', [key]);
    assert.equal((await db.query('update public.buffer_native_draft_claims set confirmed=false where claim_key=$1 returning claim_key', [key])).rows.length, 0);
    await assert.rejects(db.query('delete from public.buffer_native_draft_claims where claim_key=$1', [key]));
    assert.deepEqual((await db.query('select identity,observed_post_id,confirmed from public.buffer_native_draft_claims')).rows,
      [{ identity, observed_post_id: 'post_1', confirmed: true }]);
    await db.exec('reset role; set role service_role');
    assert.equal((await db.query('select count(*)::int as count from public.buffer_native_draft_claims')).rows[0].count, 2);
    await assert.rejects(db.query('select capability_hash from public.buffer_native_draft_claims'));
    await assert.rejects(db.query(claim, ['f'.repeat(64), identity, digest(cap)]));
    await assert.rejects(db.query('update public.buffer_native_draft_claims set observed_post_id=$1 where claim_key=$2', ['forbidden', key]));
    await assert.rejects(db.query('update public.buffer_native_draft_claims set confirmed=true where claim_key=$1', [key]));
    await assert.rejects(db.query('delete from public.buffer_native_draft_claims where claim_key=$1', [key]));
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select * from public.buffer_native_draft_claims'));
    await db.exec('reset role; set role authenticated');
    await assert.rejects(db.query('select * from public.buffer_native_draft_claims'));
    await db.exec('reset role');
  } finally { await db.close(); }
});

// The separately governed release must never be replayed by automatic discovery.
test('native Buffer disposable schema is isolated from automatic migrations', async () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  for (const name of (await readdir(dir)).filter(name => name.endsWith('.sql'))) {
    assert.notEqual(name, '20261204040459_buffer_native_draft_claims.sql');
    const sql = await readFile(new URL(name, dir), 'utf8');
    assert.doesNotMatch(sql, /\b(?:buffer_native_draft_claims|buffer_native_review_decisions|buffer_native_clearances|blindboxai_native_claim_writer|blindboxai_native_review_writer|blindboxai_native_clearance_writer)\b/i, name);
  }
});
