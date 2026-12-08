import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Disposable PostgreSQL only. No network, project credentials or hosted changes.
test('native draft ledger SQL enforces atomic insert, role separation and immutable receipt', async () => {
  const db = new PGlite();
  const key = 'a'.repeat(64), identity = 'b'.repeat(64);
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    const migration = await readFile(new URL('../supabase/migrations/20261204040459_buffer_native_draft_claims.sql', import.meta.url));
    const fixture = await readFile(new URL('../tests/fixtures/buffer-native-draft-ledger.sql', import.meta.url));
    const evidence = await readFile(new URL('../tests/fixtures/buffer-native-evidence-store.sql', import.meta.url));
    assert.deepEqual(migration, Buffer.concat([fixture, Buffer.from('\n'), evidence]), 'migration must match both reviewed SQL fixtures byte for byte');
    await db.exec(migration.toString('utf8'));
    await db.exec('set role service_role');
    const claim = 'insert into public.buffer_native_draft_claims (claim_key,identity) values ($1,$2) on conflict (claim_key) do nothing returning claim_key';
    assert.equal((await db.query(claim, [key, identity])).rows.length, 1);
    assert.equal((await db.query(claim, [key, 'c'.repeat(64)])).rows.length, 0);
    await assert.rejects(db.query('update public.buffer_native_draft_claims set confirmed=true where claim_key=$1', [key]));
    await assert.rejects(db.query('update public.buffer_native_draft_claims set observed_post_id=$1, confirmed=true where claim_key=$2', ['post_1', key]), /native_draft_receipt_checkpoint_required/);
    assert.deepEqual((await db.query('select observed_post_id,confirmed from public.buffer_native_draft_claims')).rows,
      [{ observed_post_id: null, confirmed: false }]);
    await db.query('update public.buffer_native_draft_claims set observed_post_id=$1 where claim_key=$2', ['post_1', key]);
    await assert.rejects(db.query('update public.buffer_native_draft_claims set observed_post_id=$1 where claim_key=$2', ['post_2', key]));
    await assert.rejects(db.query('update public.buffer_native_draft_claims set identity=$1 where claim_key=$2', ['c'.repeat(64), key]));
    await db.query('update public.buffer_native_draft_claims set confirmed=true where claim_key=$1', [key]);
    await assert.rejects(db.query('update public.buffer_native_draft_claims set confirmed=false where claim_key=$1', [key]));
    await assert.rejects(db.query('delete from public.buffer_native_draft_claims where claim_key=$1', [key]));
    assert.deepEqual((await db.query('select identity,observed_post_id,confirmed from public.buffer_native_draft_claims')).rows,
      [{ identity, observed_post_id: 'post_1', confirmed: true }]);
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select * from public.buffer_native_draft_claims'));
    await db.exec('reset role; set role authenticated');
    await assert.rejects(db.query('select * from public.buffer_native_draft_claims'));
    await db.exec('reset role');
  } finally { await db.close(); }
});
