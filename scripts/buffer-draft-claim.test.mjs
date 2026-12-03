import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimNativeDraft } from '../lib/buffer-draft-claim.mjs';

function fixture() {
  const rows = new Map();
  const events = [];
  const ledger = {
    async claim({ key, identity }) {
      events.push('claim');
      if (rows.has(key)) return { identity: rows.get(key).identity, acquired: false };
      rows.set(key, { identity }); return { identity, acquired: true };
    },
    async observe({ key, id }) { events.push('observe'); rows.get(key).id = id; },
    async confirm({ key }) { events.push('confirm'); rows.get(key).confirmed = true; },
  };
  const input = { channelId: 'yt', text: 'reviewed', saveToDraft: true, needsApproval: true,
    mode: 'addToQueue', schedulingType: 'notification',
    assets: [{ video: { url: 'https://media.example/approved.mp4' } }],
    metadata: { youtube: { title: 'Approved title', madeForKids: false, isAiGenerated: true } } };
  const expectedInput = structuredClone(input);
  const receipt = { data: { createPost: { post: { id: 'p1', channelId: 'yt', text: 'reviewed', status: 'needs_approval' } } } };
  const args = { run: 'rv-0123456789abcdef', mediaSha: 'a'.repeat(64), destination: 'yt', input, ledger,
    send: async () => { events.push('send'); return receipt; },
    verify: async ({ id, input: actual }) => {
      assert.equal(id, 'p1');
      assert.deepEqual(actual, expectedInput);
      events.push('verify'); return true;
    } };
  return { args, events, rows, receipt };
}

test('persist claim and observed ID before verification and confirmation', async () => {
  const { args, events, rows } = fixture();
  let releaseObserve, releaseVerify;
  const observeGate = new Promise(resolve => { releaseObserve = resolve; });
  const verifyGate = new Promise(resolve => { releaseVerify = resolve; });
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const observe = args.ledger.observe;
  const verify = args.verify;
  args.ledger.observe = async data => {
    events.push('observe-start');
    await observeGate;
    await observe(data);
  };
  args.verify = async data => {
    events.push('verify-start');
    await verifyGate;
    return verify(data);
  };
  const pending = claimNativeDraft(args);
  // Observe any early rejection without suppressing it at the final await.
  pending.catch(() => {});
  try {
    await tick();
    assert.deepEqual(events, ['claim', 'send', 'observe-start']);
    assert.equal([...rows.values()][0].id, undefined);
    releaseObserve();
    await tick();
    assert.deepEqual(events, ['claim', 'send', 'observe-start', 'observe', 'verify-start']);
    assert.equal([...rows.values()][0].id, 'p1');
    assert.equal([...rows.values()][0].confirmed, undefined);
    releaseVerify();
    assert.deepEqual(await pending, { state: 'AWAITING_OWNER', id: 'p1', published: false });
    assert.deepEqual(events, ['claim', 'send', 'observe-start', 'observe', 'verify-start', 'verify', 'confirm']);
  } finally {
    releaseObserve();
    releaseVerify();
    await pending.catch(() => {});
  }
  assert.deepEqual(await claimNativeDraft(args), { state: 'RECONCILIATION_REQUIRED' });
  assert.equal(events.filter(e => e === 'send').length, 1);
});
test('ambiguous receipt, failed readback and lost response cannot retry create', async () => {
  for (const mode of ['status', 'readback', 'transport']) {
    const { args, events, rows, receipt } = fixture();
    if (mode === 'status') receipt.data.createPost.post.status = 'scheduled';
    if (mode === 'readback') args.verify = async () => false;
    if (mode === 'transport') args.send = async () => { events.push('send'); throw Error('lost'); };
    await assert.rejects(claimNativeDraft(args));
    assert.equal([...rows.values()][0].id, mode === 'transport' ? undefined : 'p1');
    assert.deepEqual(await claimNativeDraft(args), { state: 'RECONCILIATION_REQUIRED' });
    assert.equal(events.filter(e => e === 'send').length, 1);
    assert.ok(!events.includes('confirm'));
  }
});
test('cross-run duplicate and concurrent claim cannot create another draft', async () => {
  const { args, events } = fixture();
  const original = args.send;
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  args.send = async () => { await wait; return original(); };
  const first = claimNativeDraft(args);
  try {
    assert.deepEqual(await claimNativeDraft(args), { state: 'RECONCILIATION_REQUIRED' });
    await assert.rejects(claimNativeDraft({ ...args, run: 'rv-fedcba9876543210' }), /conflict/);
  } finally { release(); }
  await first;
  assert.equal(events.filter(e => e === 'send').length, 1);
});
test('reject unsafe flags and missing durable interfaces before touching ledger', async () => {
  const { args, events } = fixture();
  for (const patch of [{ saveToDraft: false }, { needsApproval: false }, { mode: 'shareNow' }, { schedulingType: 'automatic' }, { channelId: 'wrong' }]) {
    await assert.rejects(claimNativeDraft({ ...args, input: { ...args.input, ...patch } }));
  }
  await assert.rejects(claimNativeDraft({ ...args, ledger: new Map() }));
  assert.deepEqual(events, []);
});
test('payload is snapshotted before claim awaits', async () => {
  const { args } = fixture();
  const original = args.ledger.claim;
  args.ledger.claim = async data => { args.input.text = 'altered'; return original(data); };
  const send = args.send;
  args.send = async payload => { assert.equal(payload.text, 'reviewed'); return send(payload); };
  assert.equal((await claimNativeDraft(args)).published, false);
});

test('empty GraphQL errors array is not an error when receipt and readback match', async () => {
  const { args, receipt } = fixture();
  receipt.errors = [];
  assert.deepEqual(await claimNativeDraft(args), { state: 'AWAITING_OWNER', id: 'p1', published: false });
});

test('nonempty GraphQL errors array remains fail-closed without retry', async () => {
  const { args, receipt, events } = fixture();
  receipt.errors = [{ message: 'provider rejected request' }];
  await assert.rejects(claimNativeDraft(args), /Ambiguous draft receipt/);
  assert.deepEqual(await claimNativeDraft(args), { state: 'RECONCILIATION_REQUIRED' });
  assert.equal(events.filter(e => e === 'send').length, 1);
});

test('checkpoint failure exposes observed ID without verifying, confirming or resending', async () => {
  const { args, events, rows } = fixture();
  args.ledger.observe = async () => { throw new Error('database unavailable'); };
  await assert.rejects(claimNativeDraft(args), error => {
    assert.equal(error.code, 'DRAFT_CHECKPOINT_FAILED');
    assert.equal(error.observedPostId, 'p1');
    return true;
  });
  assert.equal([...rows.values()][0].confirmed, undefined);
  assert.deepEqual(await claimNativeDraft(args), { state: 'RECONCILIATION_REQUIRED' });
  assert.deepEqual(events, ['claim', 'send', 'claim']);
});
