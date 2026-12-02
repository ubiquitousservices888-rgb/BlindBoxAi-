// Disposable baseline only: no production client, credential, or publishing route.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import test from 'node:test';

const channels = ['youtube', 'tiktok'];
const run = 'rv-0123456789abcdef';
const sha = 'a'.repeat(64);
const media = `https://media.example/media/review/sha256-${sha}.mp4`;
const landing = 'https://www.blindboxai.com/guides/mew-ex-152-vs-158';
const disclosure = 'Affiliate disclosure: I may earn a commission.';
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
  assert.equal(permission, 'requires_approval');
  assert.ok(channels.includes(item.channel));
  assert.equal(target.service, item.channel);
  assert.equal(target.id, item.channelId);
  assert.match(item.run, /^rv-[a-f0-9]{16}$/);
  assert.match(item.sha, /^[a-f0-9]{64}$/);
  assert.equal(item.media, `https://media.example/media/review/sha256-${item.sha}.mp4`);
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
    saveToDraft: true, needsApproval: true,
    assets: [{ video: { url: item.media } }],
    metadata: item.channel === 'youtube'
      ? { youtube: { title: item.title, categoryId: '27', madeForKids: item.audience === 'made_for_kids', isAiGenerated: item.ai } }
      : { tiktok: { isAiGenerated: item.ai } },
  };
}

const keyFor = (item) => createHash('sha256').update(`${item.sha}:${item.channel}`).digest('hex');
const mutation = 'mutation Draft($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id status text channelId } } ... on MutationError { message } } }';

// In-memory ledger models an atomic claim, not a production DB implementation.
// Claim BEFORE the request. A lost response stays indeterminate; never retry create.
async function handoff(item, target, permission, ledger, send) {
  const input = draftInput(item, target, permission);
  const key = keyFor(item);
  const identity = createHash('sha256').update(JSON.stringify({ run: item.run, input })).digest('hex');
  if (ledger.has(key)) {
    const existing = ledger.get(key);
    if (existing.identity !== identity) throw new Error('Duplicate media has a different draft identity');
    return existing.result;
  }
  ledger.set(key, { identity, result: { state: 'RECONCILIATION_REQUIRED' } });
  const response = await send({ query: mutation, variables: { input } });
  const post = response?.data?.createPost?.post;
  // Retain an observed provider ID for read-only reconciliation, not approval proof.
  if (typeof post?.id === 'string' && post.id.trim()) {
    ledger.set(key, { identity, result: { state: 'RECONCILIATION_REQUIRED', observedPostId: post.id } });
  }
  if (response?.errors || !post?.id || !['draft', 'needs_approval'].includes(post.status) ||
      post.channelId !== input.channelId || post.text !== input.text) {
    throw new Error('Draft receipt not verified; reconcile without retry');
  }
  const result = { state: 'AWAITING_OWNER', id: post.id, published: false };
  ledger.set(key, { identity, result });
  return result;
}

const target = (channel) => ({ id: `test-${channel}`, service: channel });
const validReceipt = (input) => ({ data: { createPost: { post: { id: `draft-${input.channelId}`, status: 'needs_approval', text: input.text, channelId: input.channelId } } } });

test('two channel draft-only handoffs via disposable loopback HTTP preserve campaign and AI settings', async () => {
  const received = [];
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const part of req) raw += part;
    const body = JSON.parse(raw); received.push(body);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(validReceipt(body.variables.input)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const send = async body => (await fetch(`http://127.0.0.1:${server.address().port}`, { method: 'POST', body: JSON.stringify(body) })).json();
    const ledger = new Map();
    for (const channel of channels) {
      const item = fixture(channel);
      const result = await handoff(item, target(channel), 'requires_approval', ledger, send);
      assert.deepEqual(result, { state: 'AWAITING_OWNER', id: `draft-test-${channel}`, published: false });
      assert.deepEqual(await handoff(item, target(channel), 'requires_approval', ledger, send), result);
    }
    assert.equal(received.length, 2);
    for (const [i, request] of received.entries()) {
      const input = request.variables.input;
      assert.equal(input.saveToDraft, true);
      assert.equal(input.needsApproval, true);
      assert.equal(input.mode, 'addToQueue');
      assert.equal(input.schedulingType, 'notification');
      assert.equal(input.metadata[channels[i]].isAiGenerated, true);
      assert.ok(input.text.includes(`campaign=bb-${run}&source=${channels[i]}`));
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
  for (const [sendFailure, expected] of [
    [async () => { throw new Error('lost response'); }, { state: 'RECONCILIATION_REQUIRED' }],
    [async ({ variables: { input } }) => ({ data: { createPost: { post: { ...validReceipt(input).data.createPost.post, status: 'scheduled' } } } }),
      { state: 'RECONCILIATION_REQUIRED', observedPostId: 'draft-test-youtube' }],
  ]) {
    const ledger = new Map(); let calls = 0;
    const send = async body => { calls++; return sendFailure(body); };
    const item = fixture('youtube');
    await assert.rejects(handoff(item, target('youtube'), 'requires_approval', ledger, send));
    assert.deepEqual(await handoff(item, target('youtube'), 'requires_approval', ledger, send), expected);
    assert.equal(calls, 1);
  }
});

test('same content hash on different URL or run cannot create another draft for the same channel', async () => {
  const ledger = new Map(); let calls = 0;
  const send = async ({ variables: { input } }) => { calls++; return validReceipt(input); };
  const item = fixture('youtube');
  await handoff(item, target('youtube'), 'requires_approval', ledger, send);
  const nextRun = 'rv-fedcba9876543210';
  const next = { ...item, run: nextRun, cta: item.cta.replace(run, nextRun), caption: item.caption.replace(run, nextRun) };
  await assert.rejects(handoff(next, target('youtube'), 'requires_approval', ledger, send), /different draft identity/);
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
    state: 'RECONCILIATION_REQUIRED', observedPostId: 'draft-test-youtube',
  });
  assert.equal(calls, 1);
});

test('concurrent same-media claims cannot create two drafts while first request is outstanding', async () => {
  const ledger = new Map(); let calls = 0; let release;
  const pending = new Promise(resolve => { release = resolve; });
  const item = fixture('youtube');
  const send = async ({ variables: { input } }) => { calls++; await pending; return validReceipt(input); };
  const first = handoff(item, target('youtube'), 'requires_approval', ledger, send);
  try {
    assert.deepEqual(await handoff(item, target('youtube'), 'requires_approval', ledger, send), { state: 'RECONCILIATION_REQUIRED' });
    assert.equal(calls, 1);
  } finally { release(); }
  assert.deepEqual(await first, { state: 'AWAITING_OWNER', id: 'draft-test-youtube', published: false });
  assert.equal(calls, 1);
});
