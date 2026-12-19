// Disposable baseline only: no production client, credential, or publishing route.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { DISCLOSURE as disclosure } from '../lib/daily-product-pipeline.mjs';
import { claimNativeDraft } from '../lib/buffer-draft-claim.mjs';
import { createServer } from 'node:http';
import test from 'node:test';

const channels = ['youtube', 'tiktok'];
const run = 'rv-0123456789abcdef';
const sourceBytes = Buffer.from('disposable candidate video bytes');
const sha = createHash('sha256').update(sourceBytes).digest('hex');
const media = `https://fixture.public.blob.vercel-storage.com/media/review/sha256-${sha}.mp4`;
const alternateMedia = `https://fixture.public.blob.vercel-storage.com/media/review/copy/sha256-${sha}.mp4`;
const landing = 'https://www.blindboxai.com/guides/mew-ex-152-vs-158';
const fixture = (channel) => ({
  channel, channelId: `test-${channel}`, run, sha, media,
  title: 'Mew ex collector research', audience: 'not_made_for_kids',
  ai: true, rightsVerified: true, inVideoDisclosure: true,
  cta: `${landing}?campaign=bb-${run}&source=${channel}`,
  caption: `Collector research ${landing}?campaign=bb-${run}&source=${channel}\n${disclosure}`,
});

// Model the draft-only request boundary. Inputs here are disposable fixtures;
// production must derive equivalent fields from the trusted existing queue.
function draftInput(item, target, permission) {
  assert.ok(['requires_approval', 'owner_manual_draft'].includes(permission), 'explicit native Buffer review mode required');
  assert.ok(channels.includes(item.channel));
  assert.equal(target.service, item.channel);
  assert.equal(target.id, item.channelId);
  assert.match(item.run, /^rv-[a-f0-9]{16}$/);
  assert.match(item.sha, /^[a-f0-9]{64}$/);
  assert.equal(item.sha, sha);
  assert.ok([media, alternateMedia].includes(item.media), 'untrusted fixture media URL');
  assert.equal(item.rightsVerified, true);
  assert.equal(item.inVideoDisclosure, true);
  assert.equal(typeof item.ai, 'boolean');
  assert.ok(['made_for_kids', 'not_made_for_kids'].includes(item.audience));
  assert.equal(item.cta, `${landing}?campaign=bb-${item.run}&source=${item.channel}`);
  assert.ok(item.caption.includes(item.cta) && item.caption.includes(disclosure));
  assert.doesNotMatch(item.caption, /https?:\/\/[^\s/]*ebay\./i);
  return {
    channelId: target.id, text: item.caption,
    schedulingType: 'notification', mode: 'addToQueue',
    saveToDraft: true, needsApproval: permission === 'requires_approval',
    assets: [{ video: { url: item.media } }],
    metadata: item.channel === 'youtube'
      ? { youtube: { title: item.title, categoryId: '27', madeForKids: item.audience === 'made_for_kids', isAiGenerated: item.ai } }
      : { tiktok: { isAiGenerated: item.ai } },
  };
}

const mutation = 'mutation Draft($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id status text channelId } } ... on MutationError { message } } }';

// Disposable ledger adapter; the claim and receipt state machine is the shared helper.
async function handoff(item, target, permission, rows, send, readback = async () => null) {
  const input = draftInput(item, target, permission);
  const ledger = {
    async claim({ key, identity }) {
      if (rows.has(key)) return { identity: rows.get(key).identity, acquired: false };
      rows.set(key, { identity, confirmed: false });
      return { identity, acquired: true };
    },
    async observe({ key, identity, id }) {
      const row = rows.get(key);
      assert.equal(row.identity, identity);
      row.observedPostId = id;
    },
    async confirm({ key, identity, id }) {
      const row = rows.get(key);
      assert.equal(row.identity, identity);
      assert.equal(row.observedPostId, id);
      row.confirmed = true;
    },
  };
  return claimNativeDraft({ run: item.run, mediaSha: item.sha, destination: target.id, input, reviewedInput: structuredClone(input), ledger,
    // Disposable test-only trust adapters; production must read authoritative records.
    verifyChannelBinding: async () => ({ verified: true, authorized: true, channelId: target.id, organizationId: 'test-org', service: target.service }),
    verifyContentProvenance: async () => ({ verified: true, mediaSha: item.sha, destination: target.id, organizationId: 'test-org', service: target.service, rightsCleared: true, attributionVerified: true, disclosuresVerified: true, platformLabelsVerified: true }),
    fetchMedia: async url => {
      assert.ok([media, alternateMedia].includes(url), 'untrusted fixture media URL');
      return new Response(sourceBytes, { headers: { 'content-type': 'video/mp4' } });
    },
    send: payload => send({ query: mutation, variables: { input: payload } }),
    verify: async ({ id, input: expected, expectedStatus }) => {
      const stored = await readback(id);
      return stored?.id === id && stored.status === expectedStatus &&
        stored.channelId === expected.channelId && stored.text === expected.text &&
        isDeepStrictEqual(stored.assets, expected.assets) && isDeepStrictEqual(stored.metadata, expected.metadata);
    },
  });
}

const target = (channel) => ({ id: `test-${channel}`, service: channel });
const validReceipt = (input) => ({ data: { createPost: { post: { id: `draft-${input.channelId}`, status: input.needsApproval ? 'needs_approval' : 'draft', text: input.text, channelId: input.channelId } } } });

test('two channel draft-only handoffs via disposable loopback HTTP preserve campaign and AI settings', async () => {
  const received = [];
  const stored = new Map();
  const reads = [];
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') {
      if (req.headers.authorization !== 'Bearer disposable-test-only') { res.writeHead(401); res.end(); return; }
      const id = req.url.slice(1); reads.push(id);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(stored.get(id) ?? null)); return;
    }
    let raw = ''; for await (const part of req) raw += part;
    const body = JSON.parse(raw); received.push(body);
    res.setHeader('content-type', 'application/json');
    const input = body.variables.input;
    const receipt = validReceipt(input);
    const post = receipt.data.createPost.post;
    stored.set(post.id, { ...structuredClone(input), ...post });
    res.end(JSON.stringify(receipt));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const send = async body => (await fetch(`http://127.0.0.1:${server.address().port}`, { method: 'POST', body: JSON.stringify(body) })).json();
    const readback = async id => (await fetch(`http://127.0.0.1:${server.address().port}/${id}`, { headers: { Authorization: 'Bearer disposable-test-only' } })).json();
    const ledger = new Map();
    for (const channel of channels) {
      const item = fixture(channel);
      const result = await handoff(item, target(channel), 'requires_approval', ledger, send, readback);
      assert.deepEqual(result, { state: 'AWAITING_OWNER', id: `draft-test-${channel}`, published: false });
      assert.deepEqual(await handoff(item, target(channel), 'requires_approval', ledger, send, readback), { state: 'RECONCILIATION_REQUIRED' });
    }
    assert.equal(received.length, 2);
    assert.deepEqual(reads, ['draft-test-youtube', 'draft-test-tiktok']);
    assert.equal([...ledger.values()].filter(row => row.confirmed).length, 2);
    for (const [i, request] of received.entries()) {
      const input = request.variables.input;
      assert.equal(input.saveToDraft, true);
      assert.equal(input.needsApproval, true);
      assert.equal(input.mode, 'addToQueue');
      assert.equal(input.schedulingType, 'notification');
      assert.equal(input.metadata[channels[i]].isAiGenerated, true);
      assert.ok(input.text.includes(`campaign=bb-${run}&source=${channels[i]}`));
      assert.ok(input.text.includes(disclosure));
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('missing rights, disclosure, explicit audience, altered CTA, wrong channel and full-access credentials refuse before transport', async () => {
  let calls = 0;
  const send = async () => { calls++; };
  for (const change of [{ rightsVerified: false }, { inVideoDisclosure: false }, { ai: null }, { audience: '' }, { cta: landing }, { channel: 'linkedin' }, { caption: 'wrong' }, { media: 'https://other.example/file.mp4' }]) {
    await assert.rejects(handoff({ ...fixture('youtube'), ...change }, target('youtube'), 'requires_approval', new Map(), send));
  }
  await assert.rejects(handoff(fixture('youtube'), target('tiktok'), 'requires_approval', new Map(), send));
  await assert.rejects(handoff(fixture('youtube'), target('youtube'), 'full_access', new Map(), send));
  assert.equal(calls, 0);
});

test('transport loss and non-draft receipt remain blocked on retry', async () => {
  for (const [sendFailure, observedPostId] of [
    [async () => { throw new Error('lost response'); }, undefined],
    [async ({ variables: { input } }) => ({ data: { createPost: { post: { ...validReceipt(input).data.createPost.post, status: 'scheduled' } } } }),
      'draft-test-youtube'],
  ]) {
    const ledger = new Map(); let calls = 0;
    const send = async body => { calls++; return sendFailure(body); };
    const item = fixture('youtube');
    await assert.rejects(handoff(item, target('youtube'), 'requires_approval', ledger, send));
    assert.deepEqual(await handoff(item, target('youtube'), 'requires_approval', ledger, send), { state: 'RECONCILIATION_REQUIRED' });
    assert.equal([...ledger.values()][0].observedPostId, observedPostId);
    assert.equal([...ledger.values()][0].confirmed, false);
    assert.equal(calls, 1);
  }
});

test('same content hash on different URL or run cannot create another draft for the same channel', async () => {
  const ledger = new Map(); let calls = 0;
  const send = async ({ variables: { input } }) => { calls++; return validReceipt(input); };
  const item = fixture('youtube');
  const readback = async () => ({ ...draftInput(item, target('youtube'), 'requires_approval'), id: 'draft-test-youtube', status: 'needs_approval' });
  await handoff(item, target('youtube'), 'requires_approval', ledger, send, readback);
  const nextRun = 'rv-fedcba9876543210';
  const next = { ...item, run: nextRun, cta: item.cta.replace(run, nextRun), caption: item.caption.replace(run, nextRun) };
  await assert.rejects(handoff(next, target('youtube'), 'requires_approval', ledger, send), /identity conflict/i);
  const alternate = { ...item, media: alternateMedia };
  assert.notEqual(alternate.media, item.media);
  assert.equal(draftInput(alternate, target('youtube'), 'requires_approval').assets[0].video.url, alternateMedia);
  await assert.rejects(handoff(alternate, target('youtube'), 'requires_approval', ledger, send), /identity conflict/i);
  await assert.rejects(handoff({ ...item, media: 'https://other.example/file.mp4' }, target('youtube'), 'requires_approval', ledger, send));
  assert.equal(calls, 1);
});

test('ambiguous receipt retains observed ID for reconciliation but never approves or retries', async () => {
  const ledger = new Map(); let calls = 0;
  const item = fixture('youtube');
  const send = async ({ variables: { input } }) => {
    calls++;
    return { data: { createPost: { post: { ...validReceipt(input).data.createPost.post, status: 'scheduled' } } } };
  };
  await assert.rejects(handoff(item, target('youtube'), 'requires_approval', ledger, send), /reconcile without retry/);
  assert.deepEqual(await handoff(item, target('youtube'), 'requires_approval', ledger, send), {
    state: 'RECONCILIATION_REQUIRED',
  });
  assert.equal([...ledger.values()][0].observedPostId, 'draft-test-youtube');
  assert.equal([...ledger.values()][0].confirmed, false);
  assert.equal(calls, 1);
});

test('single-process Map mock: overlapping same-media handoffs cannot send twice', async () => {
  const ledger = new Map(); let calls = 0; let release;
  const pending = new Promise(resolve => { release = resolve; });
  const item = fixture('youtube');
  const send = async ({ variables: { input } }) => { calls++; await pending; return validReceipt(input); };
  const readback = async () => ({ ...draftInput(item, target('youtube'), 'requires_approval'), id: 'draft-test-youtube', status: 'needs_approval' });
  const first = handoff(item, target('youtube'), 'requires_approval', ledger, send, readback);
  await new Promise(resolve => setImmediate(resolve));
  try {
    assert.deepEqual(await handoff(item, target('youtube'), 'requires_approval', ledger, send), { state: 'RECONCILIATION_REQUIRED' });
    assert.equal(calls, 1);
  } finally { release(); }
  assert.deepEqual(await first, { state: 'AWAITING_OWNER', id: 'draft-test-youtube', published: false });
  assert.equal(calls, 1);
});

test('malformed IDs cannot confirm or retry', async () => {
  for (const id of [123, ' ', '', null]) {
    const ledger = new Map(); let calls = 0;
    const item = fixture('youtube');
    const send = async ({ variables: { input } }) => {
      calls++;
      return { data: { createPost: { post: { ...validReceipt(input).data.createPost.post, id } } } };
    };
    await assert.rejects(handoff(item, target('youtube'), 'requires_approval', ledger, send), /receipt/i);
    assert.deepEqual(await handoff(item, target('youtube'), 'requires_approval', ledger, send), { state: 'RECONCILIATION_REQUIRED' });
    assert.equal(calls, 1);
  }
});

test('wrong media or metadata in readback cannot confirm or retry', async () => {
  const item = fixture('youtube');
  for (const patch of [{ assets: [] }, { metadata: {} }, { status: 'scheduled' }, { id: 'wrong' }]) {
    const ledger = new Map(); let calls = 0; let reads = 0;
    const send = async ({ variables: { input } }) => { calls++; return validReceipt(input); };
    const readback = async () => { reads++; return { ...draftInput(item, target('youtube'), 'requires_approval'), id: 'draft-test-youtube', status: 'needs_approval', ...patch }; };
    await assert.rejects(handoff(item, target('youtube'), 'requires_approval', ledger, send, readback), /readback/i);
    assert.equal(reads, 1);
    assert.deepEqual(await handoff(item, target('youtube'), 'requires_approval', ledger, send, readback), { state: 'RECONCILIATION_REQUIRED' });
    assert.equal(calls, 1);
  }
});

test('single-member owner handoff creates only native manual drafts and requires explicit Buffer release', async () => {
  const ledger = new Map();
  const sends = [];
  const stored = new Map();
  const send = async ({ variables: { input } }) => {
    assert.equal(input.saveToDraft, true);
    assert.equal(input.needsApproval, false);
    assert.equal(input.mode, 'addToQueue');
    assert.equal(input.schedulingType, 'notification');
    assert.equal(input.dueAt, undefined);
    sends.push(structuredClone(input));
    const response = validReceipt(input);
    const post = response.data.createPost.post;
    assert.equal(post.status, 'draft');
    stored.set(post.id, { ...structuredClone(input), ...post });
    return response;
  };
  for (const channel of channels) {
    const item = fixture(channel);
    const response = await handoff(item, target(channel), 'owner_manual_draft', ledger, send, async id => stored.get(id));
    assert.deepEqual(response, { state: 'AWAITING_OWNER', id: `draft-test-${channel}`, published: false });
    assert.deepEqual(await handoff(item, target(channel), 'owner_manual_draft', ledger, send, async id => stored.get(id)), {
      state: 'RECONCILIATION_REQUIRED',
    });
  }
  assert.equal(sends.length, 2);
  assert.equal([...ledger.values()].filter(x => x.confirmed).length, 2);
  assert.ok([...stored.values()].every(x => x.status === 'draft'));
  assert.ok([...stored.values()].every(x => x.saveToDraft === true && x.needsApproval === false));
});

test('owner manual draft cannot become queued, sent or approval-pending before explicit owner release', async () => {
  const item = fixture('youtube');
  for (const status of ['buffer', 'scheduled', 'sent', 'needs_approval']) {
    const ledger = new Map();
    let calls = 0;
    const send = async ({ variables: { input } }) => {
      calls++;
      return { data: { createPost: { post: { ...validReceipt(input).data.createPost.post, status } } } };
    };
    await assert.rejects(handoff(item, target('youtube'), 'owner_manual_draft', ledger, send), /Ambiguous draft receipt/);
    assert.equal([...ledger.values()][0].confirmed, false);
    assert.deepEqual(await handoff(item, target('youtube'), 'owner_manual_draft', ledger, send), { state: 'RECONCILIATION_REQUIRED' });
    assert.equal(calls, 1);
  }
});
