import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createBufferDraftLedger } from '../lib/buffer-draft-ledger.mjs';
import { claimNativeDraft } from '../lib/buffer-draft-claim.mjs';

const url = 'https://lazzdoadoqzrzlarerfx.supabase.co';
const key = 'a'.repeat(64), identity = 'b'.repeat(64);
const apiKey = 'sb_publishable_disposable';
const roleToken = role => ['e30', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'fixture'].join('.');
const claimWriterToken = roleToken('blindboxai_native_claim_writer');
const credentials = { apiKey, claimWriterToken };
function server({ overlapFirstTwoPosts = false } = {}) {
  const rows = new Map();
  const calls = [];
  let arrivals = 0, release;
  const bothArrived = new Promise(resolve => { release = resolve; });
  const fetchImpl = async (target, init) => {
    const q = target.searchParams;
    assert.equal(target.origin, url);
    assert.equal(target.pathname, '/rest/v1/buffer_native_draft_claims');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('apikey'), apiKey);
    assert.equal(headers.get('authorization'), 'Bearer ' + claimWriterToken);
    assert.equal(headers.get('content-type'), 'application/json');
    assert.equal(init.redirect, 'error');
    calls.push(init.method);
    const body = init.body && JSON.parse(init.body);
    const reply = value => Response.json(value);
    if (init.method === 'POST') {
      assert.equal(init.headers.Prefer, 'resolution=ignore-duplicates,return=representation');
      assert.equal(q.get('on_conflict'), 'claim_key');
      if (overlapFirstTwoPosts && arrivals < 2) {
        arrivals++;
        assert.equal(rows.size, 0, 'both requests must arrive before either insert');
        if (arrivals === 2) release();
        let timer;
        try {
          await Promise.race([bothArrived, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('second claim did not overlap')), 1000);
          })]);
        } finally { clearTimeout(timer); }
      }
      if (rows.has(body.claim_key)) return reply([]);
      const row = { ...body, observed_post_id: null, confirmed: false };
      rows.set(body.claim_key, row);
      return reply([row]);
    }
    const row = rows.get(q.get('claim_key')?.slice(3));
    if (init.method === 'GET') return reply(row ? [row] : []);
    assert.equal(init.method, 'PATCH');
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).length === 0 ||
        Object.keys(body).some(field => !['observed_post_id', 'confirmed'].includes(field))) {
      return new Response('forbidden ledger update fields', { status: 403 });
    }
    if (('confirmed' in body && typeof body.confirmed !== 'boolean') ||
        ('observed_post_id' in body && body.observed_post_id !== null &&
          (typeof body.observed_post_id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(body.observed_post_id)))) {
      return new Response('invalid ledger update value', { status: 400 });
    }
    if (!row || q.get('identity') !== `eq.${row.identity}` || row.confirmed) return reply([]);
    if ('observed_post_id' in body && row.observed_post_id !== null && row.observed_post_id !== body.observed_post_id) return reply([]);
    if ('observed_post_id' in body && body.observed_post_id !== null && [...rows.values()].some(other => other !== row && other.observed_post_id === body.observed_post_id)) {
      return new Response('duplicate provider receipt', { status: 409 });
    }
    if ('confirmed' in body && q.get('observed_post_id') !== `eq.${row.observed_post_id}`) return reply([]);
    const next = { ...row, ...body };
    if (next.confirmed && (row.observed_post_id === null || next.observed_post_id === null)) {
      return new Response('confirmation requires a receipt', { status: 409 });
    }
    Object.assign(row, next);
    return reply([row]);
  };
  return { rows, calls, fetchImpl, arrivals: () => arrivals, adapter: () => createBufferDraftLedger({ url, ...credentials, fetchImpl }) };
}

test('separate adapters share one claim; receipt cannot be overwritten or confirmed under wrong identity', async () => {
  const s = server({ overlapFirstTwoPosts: true });
  const a = s.adapter(), b = s.adapter();
  const outcomes = await Promise.all([a.claim({ key, identity }), b.claim({ key, identity })]);
  assert.equal(s.arrivals(), 2);
  assert.equal(outcomes.filter(x => x.acquired).length, 1);
  assert.equal(s.rows.size, 1);
  assert.deepEqual(await b.claim({ key, identity: 'c'.repeat(64) }), { identity, acquired: false });
  await a.observe({ key, identity, id: 'post_1' });
  await assert.rejects(b.observe({ key, identity, id: 'post_2' }), /checkpoint/);
  await assert.rejects(b.confirm({ key, identity: 'c'.repeat(64), id: 'post_1' }), /confirmation/);
  await assert.rejects(b.confirm({ key, identity, id: 'post_2' }), /confirmation/);
  await b.confirm({ key, identity, id: 'post_1' });
  assert.equal(s.rows.get(key).confirmed, true);
  await assert.rejects(b.observe({ key, identity, id: 'post_1' }), /checkpoint/);
  assert.equal((await s.adapter().claim({ key, identity })).acquired, false);
});

test('different claims cannot observe or confirm the same Buffer post ID', async () => {
  const s = server();
  const a = s.adapter(), b = s.adapter();
  const otherKey = 'd'.repeat(64), otherIdentity = 'e'.repeat(64);
  assert.equal((await a.claim({ key, identity })).acquired, true);
  assert.equal((await b.claim({ key: otherKey, identity: otherIdentity })).acquired, true);
  await a.observe({ key, identity, id: 'shared_post' });
  await assert.rejects(b.observe({ key: otherKey, identity: otherIdentity, id: 'shared_post' }), /HTTP 409/);
  await assert.rejects(b.confirm({ key: otherKey, identity: otherIdentity, id: 'shared_post' }), /confirmation/);
  await a.confirm({ key, identity, id: 'shared_post' });
  assert.equal(s.rows.get(key).confirmed, true);
  assert.equal(s.rows.get(otherKey).observed_post_id, null);
  assert.equal(s.rows.get(otherKey).confirmed, false);
});

test('lost Buffer response leaves persistent claim across adapter replacement', async () => {
  const s = server(); let sends = 0;
  const sourceBytes = Buffer.from('disposable ledger video bytes');
  const mediaSha = createHash('sha256').update(sourceBytes).digest('hex');
  const mediaUrl = `https://fixture.public.blob.vercel-storage.com/media/review/sha256-${mediaSha}.mp4`;
  const input = { channelId: 'yt', text: 'reviewed', saveToDraft: true, needsApproval: true, mode: 'addToQueue', schedulingType: 'notification',
    assets: [{ video: { url: mediaUrl } }] };
  const args = { run: 'rv-0123456789abcdef', mediaSha, destination: 'yt', input, reviewedInput: structuredClone(input),
    verifyChannelBinding: async () => ({ verified: true, authorized: true, channelId: 'yt', organizationId: 'test-org', service: 'youtube' }),
    verifyContentProvenance: async () => ({ verified: true, mediaSha, destination: 'yt', organizationId: 'test-org', service: 'youtube', rightsCleared: true, attributionVerified: true, disclosuresVerified: true, platformLabelsVerified: true }),
    fetchMedia: async (url) => { assert.equal(url, mediaUrl); return new Response(sourceBytes, { headers: { 'content-type': 'video/mp4' } }); },
    send: async () => { sends++; throw new Error('lost'); }, verify: async () => true };
  await assert.rejects(claimNativeDraft({ ...args, ledger: s.adapter() }), /lost/);
  assert.deepEqual(await claimNativeDraft({ ...args, ledger: s.adapter() }), { state: 'RECONCILIATION_REQUIRED' });
  assert.equal(sends, 1);
});

test('mock ledger rejects wrong endpoint and missing or incorrect authentication before mutation', async () => {
  const s = server();
  const endpoint = '/rest/v1/buffer_native_draft_claims';
  const validHeaders = { apikey: apiKey, Authorization: 'Bearer ' + claimWriterToken, 'Content-Type': 'application/json' };
  const cases = [
    ['/', validHeaders],
    ['/rest/v1/other', validHeaders],
    [endpoint, { Authorization: validHeaders.Authorization, 'Content-Type': 'application/json' }],
    [endpoint, { ...validHeaders, apikey: 'wrong' }],
    [endpoint, { apikey: validHeaders.apikey, 'Content-Type': 'application/json' }],
    [endpoint, { ...validHeaders, Authorization: 'Bearer wrong' }],
  ];
  for (const [path, headers] of cases) {
    const target = new URL(path, url);
    target.searchParams.set('on_conflict', 'claim_key');
    await assert.rejects(s.fetchImpl(target, {
      method: 'POST', redirect: 'error',
      headers: { ...headers, Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify({ claim_key: key, identity }),
    }), { code: 'ERR_ASSERTION' });
  }
  assert.equal(s.rows.size, 0);
  assert.deepEqual(s.calls, []);
});

test('mock ledger enforces immutable fields and receipt-before-confirmation without state changes on rejection', async () => {
  const s = server();
  const a = s.adapter();
  await a.claim({ key, identity });
  const patch = async (body, receipt = 'null') => {
    const target = new URL('/rest/v1/buffer_native_draft_claims', url);
    target.searchParams.set('claim_key', `eq.${key}`);
    target.searchParams.set('identity', `eq.${identity}`);
    target.searchParams.set('observed_post_id', `eq.${receipt}`);
    target.searchParams.set('confirmed', 'eq.false');
    return s.fetchImpl(target, {
      method: 'PATCH', redirect: 'error',
      headers: { apikey: apiKey, Authorization: 'Bearer ' + claimWriterToken,
        'Content-Type': 'application/json', Prefer: 'return=representation' },
      body: JSON.stringify(body),
    });
  };
  const before = structuredClone(s.rows.get(key));
  for (const body of [
    { identity: 'c'.repeat(64) },
    { claim_key: 'd'.repeat(64) },
    { created_at: '2026-01-01T00:00:00Z' },
    { unexpected: true },
    { identity: 'c'.repeat(64), observed_post_id: 'post_1' },
  ]) {
    assert.equal((await patch(body)).status, 403);
    assert.deepEqual(s.rows.get(key), before);
    assert.equal(s.rows.size, 1);
  }
  for (const body of [{ observed_post_id: '' }, { observed_post_id: 123 }, { confirmed: 'true' }]) {
    assert.equal((await patch(body)).status, 400);
    assert.deepEqual(s.rows.get(key), before);
  }
  for (const body of [{ confirmed: true }, { confirmed: true, observed_post_id: null }, { confirmed: true, observed_post_id: 'post_1' }]) {
    assert.equal((await patch(body)).status, 409);
    assert.deepEqual(s.rows.get(key), before);
  }
  await a.observe({ key, identity, id: 'post_1' });
  await a.confirm({ key, identity, id: 'post_1' });
  const confirmed = structuredClone(s.rows.get(key));
  assert.deepEqual(confirmed, { ...before, observed_post_id: 'post_1', confirmed: true });
  assert.equal((await patch({ confirmed: false }, 'post_1')).status, 200);
  assert.deepEqual(s.rows.get(key), confirmed);
});

test('reject wrong project, unsafe IDs and malformed server responses', async () => {
  const s = server();
  assert.throws(() => createBufferDraftLedger({ url: 'https://other.supabase.co', ...credentials }), /dedicated/);
  assert.throws(() => createBufferDraftLedger({ url, ...credentials, claimWriterToken: '' }), /credential/);
  await assert.rejects(s.adapter().claim({ key: 'bad', identity }), /identity/);
  await assert.rejects(s.adapter().observe({ key, identity, id: 'p),or(' }), /identity/);
  assert.deepEqual(s.calls, []);
  const a = createBufferDraftLedger({ url, ...credentials, fetchImpl: async () => Response.json([{}, {}]) });
  await assert.rejects(a.claim({ key, identity }), /Ambiguous/);
  const b = createBufferDraftLedger({ url, ...credentials, fetchImpl: async () => new Response('denied', { status: 403 }) });
  await assert.rejects(b.claim({ key, identity }), /HTTP 403/);
});

test('ledger refuses shared service-role or anonymous bearer credentials before network', () => {
  const fetchImpl = () => assert.fail('invalid credentials must never reach the Data API');
  for (const patch of [
    { claimWriterToken: roleToken('service_role') },
    { claimWriterToken: roleToken('anon') },
    { claimWriterToken: 'not-a-jwt' },
    { apiKey: roleToken('service_role') },
    { apiKey: 'sb_secret_disposable' },
    { apiKey: claimWriterToken },
  ]) assert.throws(() => createBufferDraftLedger({ url, ...credentials, ...patch, fetchImpl }), /credential/);
  assert.throws(() => createBufferDraftLedger({ url, serviceKey: roleToken('service_role'), fetchImpl }), /credential/);
  assert.doesNotThrow(() => createBufferDraftLedger({ url, ...credentials, fetchImpl }));
});
