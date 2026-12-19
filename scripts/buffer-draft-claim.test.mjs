import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
  const sourceBytes = Buffer.from('disposable reviewed video bytes');
  const mediaSha = createHash('sha256').update(sourceBytes).digest('hex');
  const mediaUrl = `https://fixture.public.blob.vercel-storage.com/media/review/sha256-${mediaSha}.mp4`;
  const mediaRequests = [];
  const input = { channelId: 'yt', text: 'reviewed', saveToDraft: true, needsApproval: true,
    mode: 'addToQueue', schedulingType: 'notification',
    assets: [{ video: { url: mediaUrl } }],
    metadata: { youtube: { title: 'Approved title', madeForKids: false, isAiGenerated: true } } };
  const expectedInput = structuredClone(input);
  const receipt = { data: { createPost: { post: { id: 'p1', channelId: 'yt', text: 'reviewed', status: 'needs_approval' } } } };
  const args = { run: 'rv-0123456789abcdef', mediaSha, destination: 'yt', input, reviewedInput: structuredClone(input), ledger,
    verifyChannelBinding: async () => ({ verified: true, authorized: true, channelId: 'yt', organizationId: 'approved-org', service: 'youtube' }),
    verifyContentProvenance: async () => ({ verified: true, mediaSha, destination: 'yt', service: 'youtube', organizationId: 'approved-org', rightsCleared: true, attributionVerified: true, disclosuresVerified: true, platformLabelsVerified: true }),
    fetchMedia: async (url, options) => {
      assert.equal(url, mediaUrl);
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      assert.equal(options.cache, 'no-store');
      mediaRequests.push(url);
      return new Response(sourceBytes, { headers: { 'content-type': 'video/mp4' } });
    },
    send: async () => { events.push('send'); return receipt; },
    verify: async ({ id, input: actual }) => {
      assert.equal(id, 'p1');
      assert.deepEqual(actual, expectedInput);
      events.push('verify'); return true;
    } };
  return { args, events, rows, receipt, mediaRequests, sourceBytes };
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
  const { args, events, rows } = fixture();
  const originalClaim = args.ledger.claim;
  const outcomes = [];
  let arrivals = 0, release;
  const bothArrived = new Promise(resolve => { release = resolve; });
  args.ledger.claim = async data => {
    if (arrivals < 2) {
      arrivals++;
      assert.equal(rows.size, 0, 'both claims must arrive before either insert');
      if (arrivals === 2) release();
      let timer;
      try {
        await Promise.race([bothArrived, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('second claim did not overlap')), 2000);
        })]);
      } finally { clearTimeout(timer); }
    }
    const result = await originalClaim(data);
    outcomes.push(result);
    return result;
  };
  const results = await Promise.all([claimNativeDraft(args), claimNativeDraft(args)]);
  assert.equal(arrivals, 2);
  assert.equal(outcomes.filter(x => x.acquired === true).length, 1);
  assert.equal(outcomes.filter(x => x.acquired === false).length, 1);
  assert.deepEqual(results.map(x => x.state).sort(), ['AWAITING_OWNER', 'RECONCILIATION_REQUIRED']);
  assert.deepEqual(results.find(x => x.state === 'AWAITING_OWNER'), { state: 'AWAITING_OWNER', id: 'p1', published: false });
  assert.equal(rows.size, 1);
  assert.equal([...rows.values()][0].confirmed, true);
  assert.equal(events.filter(e => e === 'confirm').length, 1);
  await assert.rejects(claimNativeDraft({ ...args, run: 'rv-fedcba9876543210' }), /conflict/);
  assert.equal(events.filter(e => e === 'send').length, 1);
});
test('reject unsafe flags and missing durable interfaces before touching ledger', async () => {
  const { args, events } = fixture();
  for (const patch of [{ saveToDraft: false }, { needsApproval: 'false' }, { mode: 'shareNow' }, { schedulingType: 'automatic' }, { channelId: 'wrong' }, { dueAt: '2026-12-05T12:00:00Z' }, { draftId: 'existing-post' }]) {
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

test('unreviewed asset substitution, extra assets and unrelated bytes fail before a claim or send', async () => {
  const { args, events, rows } = fixture();
  const wrong = structuredClone(args.input);
  wrong.assets[0].video.url = 'https://fixture.public.blob.vercel-storage.com/media/review/other.mp4';
  await assert.rejects(claimNativeDraft({ ...args, input: wrong }), /immutable reviewed input/);
  const extra = structuredClone(args.input);
  extra.assets.push({ video: { url: extra.assets[0].video.url } });
  await assert.rejects(claimNativeDraft({ ...args, input: extra, reviewedInput: extra }), /exactly one reviewed video asset/);
  const wrongBytes = async () => new Response('unrelated bytes', { headers: { 'content-type': 'video/mp4' } });
  await assert.rejects(claimNativeDraft({ ...args, fetchMedia: wrongBytes }), /SHA-256 mismatch/);
  await assert.rejects(claimNativeDraft({ ...args, reviewedInput: undefined }), /reviewed input/);
  const unapproved = structuredClone(args.input);
  unapproved.assets[0].video.url = 'https://other.example/forged.mp4';
  await assert.rejects(claimNativeDraft({ ...args, input: unapproved, reviewedInput: unapproved,
    fetchMedia: async () => { assert.fail('unapproved host must not be fetched'); } }), /approved BlindBoxAI media host/);
  assert.deepEqual(events, []);
  assert.equal(rows.size, 0);
});

test('source is hashed before send and rechecked after readback; changed bytes quarantine the receipt', async () => {
  const { args, events, rows, mediaRequests } = fixture();
  const originalFetch = args.fetchMedia;
  let calls = 0;
  args.fetchMedia = async (...params) => {
    calls++;
    if (calls === 2) {
      assert.ok(events.includes('verify'));
      assert.ok(!events.includes('confirm'));
      return new Response('changed bytes', { headers: { 'content-type': 'video/mp4' } });
    }
    return originalFetch(...params);
  };
  await assert.rejects(claimNativeDraft(args), /SHA-256 mismatch/);
  assert.equal(calls, 2);
  assert.equal([...rows.values()][0].id, 'p1');
  assert.equal([...rows.values()][0].confirmed, undefined);
  assert.deepEqual(await claimNativeDraft(args), { state: 'RECONCILIATION_REQUIRED' });
  assert.equal(events.filter(e => e === 'send').length, 1);
  assert.equal(mediaRequests.length, 2);
});

test('canonical public-title projection preserves the original reviewed identity and rejects arbitrary edits', async () => {
  const { args, events, rows } = fixture();
  args.reviewedInput.metadata.youtube.title = '  Approved   title  ';
  const reviewed = structuredClone(args.reviewedInput);
  const canonicalHash = value => createHash('sha256').update(JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item)).digest('hex');
  const expectedIdentity = canonicalHash([args.run, args.mediaSha, args.destination, 'other_collectible', reviewed]);
  assert.notEqual(expectedIdentity, canonicalHash([args.run, args.mediaSha, args.destination, 'other_collectible', args.input]));
  const invalid = structuredClone(args.input);
  invalid.metadata.youtube.title = 'Unreviewed replacement';
  await assert.rejects(claimNativeDraft({ ...args, input: invalid }), /immutable reviewed input/);
  assert.deepEqual(events, []);
  assert.equal((await claimNativeDraft(args)).state, 'AWAITING_OWNER');
  assert.equal([...rows.values()][0].identity, expectedIdentity);
  const edited = structuredClone(reviewed);
  edited.metadata.youtube.title = 'Approved title';
  await assert.rejects(claimNativeDraft({ ...args, reviewedInput: edited }), /identity conflict/);
  assert.equal(events.filter(e => e === 'send').length, 1);
});

test('owner-only Buffer manual draft requires no collaborator approval and never schedules', async () => {
  const { args, receipt, events, rows } = fixture();
  args.input.needsApproval = false;
  args.reviewedInput.needsApproval = false;
  receipt.data.createPost.post.status = 'draft';
  let verifiedStatus;
  const immutableManualPayload = structuredClone(args.input);
  args.verify = async ({ id, input: actual, expectedStatus }) => {
    verifiedStatus = expectedStatus;
    assert.equal(id, 'p1');
    assert.deepEqual(actual, immutableManualPayload);
    events.push('verify');
    return true;
  };
  const result = await claimNativeDraft(args);
  assert.deepEqual(result, { state: 'AWAITING_OWNER', id: 'p1', published: false });
  assert.equal(verifiedStatus, 'draft');
  assert.equal(rows.size, 1);
  assert.equal([...rows.values()][0].confirmed, true);
  assert.deepEqual(events, ['claim', 'send', 'observe', 'verify', 'confirm']);
  assert.deepEqual(await claimNativeDraft(args), { state: 'RECONCILIATION_REQUIRED' });
  assert.equal(events.filter(x => x === 'send').length, 1);
});

test('manual-owner draft rejects all non-draft provider states and quarantines duplicates', async () => {
  for (const status of ['needs_approval', 'buffer', 'scheduled', 'sent', 'pending']) {
    const { args, receipt, events, rows } = fixture();
    args.input.needsApproval = false;
    args.reviewedInput.needsApproval = false;
    receipt.data.createPost.post.status = status;
    await assert.rejects(claimNativeDraft(args), /Ambiguous draft receipt/);
    assert.equal([...rows.values()][0].id, 'p1');
    assert.equal([...rows.values()][0].confirmed, undefined);
    assert.deepEqual(await claimNativeDraft(args), { state: 'RECONCILIATION_REQUIRED' });
    assert.equal(events.filter(x => x === 'send').length, 1);
    assert.ok(!events.includes('confirm'));
  }
});

test('manual-owner draft cannot silently flip reviewed approval mode or bypass immutable identity', async () => {
  const { args, events } = fixture();
  args.input.needsApproval = false;
  await assert.rejects(claimNativeDraft(args), /immutable reviewed input/);
  assert.deepEqual(events, []);
});

test('P1: fail closed before fetch or claim on missing, mismatched or unauthorized trusted channel binding', async () => {
  for (const invalid of [undefined, null, { verified: false }, { verified: true, authorized: true, channelId: 'other', organizationId: 'approved-org', service: 'youtube' }, { verified: true, authorized: false, channelId: 'yt', organizationId: 'approved-org', service: 'youtube' }, { verified: true, authorized: true, channelId: 'yt', organizationId: '', service: 'youtube' }, { verified: true, authorized: true, channelId: 'yt', organizationId: 'approved-org', service: 'other' }]) {
    const { args, events, mediaRequests } = fixture();
    args.verifyChannelBinding = invalid === undefined ? undefined : async () => invalid;
    await assert.rejects(claimNativeDraft(args), /verifiers required|Unauthorized Buffer channel binding/);
    assert.deepEqual(events, []);
    assert.deepEqual(mediaRequests, []);
  }
});
test('P1: fail closed before fetch or claim on missing rights, attribution, disclosure or labeling evidence', async () => {
  for (const field of ['verified', 'rightsCleared', 'attributionVerified', 'disclosuresVerified', 'platformLabelsVerified']) {
    const { args, events, mediaRequests } = fixture();
    const original = args.verifyContentProvenance;
    args.verifyContentProvenance = async value => ({ ...(await original(value)), [field]: false });
    await assert.rejects(claimNativeDraft(args), /Unverified video rights/);
    assert.deepEqual(events, []);
    assert.deepEqual(mediaRequests, []);
  }
  const { args, events } = fixture();
  args.verifyContentProvenance = undefined;
  await assert.rejects(claimNativeDraft(args), /verifiers required/);
  assert.deepEqual(events, []);
});

test('trusted verifiers and Buffer transport receive the exact immutable evidence on both authorization passes', async () => {
  const { args, receipt, events } = fixture();
  const expectedInput = structuredClone(args.reviewedInput);
  const expectedChannel = { destination: args.destination, channelId: args.destination };
  const expectedEvidence = { run: args.run, mediaSha: args.mediaSha, destination: args.destination, service: 'youtube', organizationId: 'approved-org', reviewedInput: expectedInput };
  const binding = args.verifyChannelBinding, provenance = args.verifyContentProvenance;
  let channelCalls = 0, proofCalls = 0;
  args.verifyChannelBinding = async actual => { assert.deepEqual(actual, expectedChannel); channelCalls++; return binding(actual); };
  args.verifyContentProvenance = async actual => {
    assert.deepEqual(actual, expectedEvidence);
    proofCalls++;
    const result = await provenance(actual);
    // Mutating a callback's defensive copy must not rewrite the reviewed input.
    actual.reviewedInput.text = 'mutated by disposable verifier';
    return result;
  };
  args.send = async actual => {
    assert.equal(channelCalls, 2); assert.equal(proofCalls, 2);
    assert.deepEqual(actual, expectedInput);
    events.push('send'); return receipt;
  };
  assert.deepEqual(await claimNativeDraft(args), { state: 'AWAITING_OWNER', id: 'p1', published: false });
  assert.deepEqual(args.reviewedInput, expectedInput);
  assert.equal(channelCalls, 2); assert.equal(proofCalls, 2);
});
