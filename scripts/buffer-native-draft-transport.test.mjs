import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeDraftTransport } from '../lib/buffer-native-draft-transport.mjs';
const youtubeId = 'a'.repeat(24), tiktokId = 'b'.repeat(24);
// Independently pinned documents, not imports from the implementation under test.
const expectedCreate = 'mutation CreateNativeDraft($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id status text channelId } } ... on MutationError { message } } }';
const expectedRead = 'query ReadNativeDraft($postId: PostId!) { post(input: { id: $postId }) { id status text channelId channelService allowedActions dueAt sentAt externalLink sharedNow shareMode schedulingType assets { type status source mimeType } metadata { __typename ... on YoutubePostMetadata { title category { categoryId } madeForKids isAiGenerated privacy type } ... on TiktokPostMetadata { isAiGenerated } } } }';
const source = 'https://lazzdoadoqzrzlarerfx.supabase.co/storage/v1/object/public/blindboxai-review-videos/media/review/test.v2.mp4';
function fixture(service = 'youtube') {
  const channelId = service === 'youtube' ? youtubeId : tiktokId;
  const input = { channelId, text: 'Reviewed caption', saveToDraft: true, needsApproval: true, mode: 'addToQueue', schedulingType: 'notification', assets: [{ video: { url: source } }], metadata: service === 'youtube' ? { youtube: { title: 'Reviewed title', categoryId: '27', madeForKids: false, isAiGenerated: true } } : { tiktok: { isAiGenerated: true } } };
  const post = { id: 'draft-1', status: 'needs_approval', allowedActions: ['viewPost'], text: input.text, channelId, channelService: service, dueAt: null, sentAt: null, externalLink: null, sharedNow: false, shareMode: 'addToQueue', schedulingType: 'notification', assets: [{ type: 'video', status: 'ready', source, mimeType: 'video/mp4' }], metadata: service === 'youtube' ? { __typename: 'YoutubePostMetadata', title: 'Reviewed title', category: { categoryId: '27' }, madeForKids: false, isAiGenerated: true, privacy: 'public', type: 'short' } : { __typename: 'TiktokPostMetadata', isAiGenerated: true } };
  const calls = [];
  const transport = createNativeDraftTransport({ token: 'disposable', youtubeId, tiktokId, fetchImpl: async (url, init) => {
    assert.equal(url, 'https://api.buffer.com'); assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store'); assert.equal(init.headers.Authorization, 'Bearer disposable');
    const request = JSON.parse(init.body); calls.push(request);
    assert.ok([expectedCreate, expectedRead].includes(request.query), 'unexpected Buffer operation');
    assert.deepEqual(request.variables, request.query === expectedCreate ? { input } : { postId: post.id });
    return Response.json(request.query === expectedCreate ? { data: { createPost: { post: { id: post.id, status: post.status, text: post.text, channelId } } } } : { data: { post } });
  } });
  const verify = () => transport.verify({ id: post.id, input, mediaUrl: source, expectedStatus: 'needs_approval' });
  return { input, post, calls, transport, verify };
}
test('real GraphQL request shapes are draft-only and readback verifies each primary service', async () => {
  for (const service of ['youtube','tiktok']) {
    const { input, calls, transport, verify } = fixture(service);
    assert.deepEqual(Object.keys(transport).sort(), ['send','validate','verify']);
    assert.equal(transport.validate(input), true);
    assert.equal(calls.length, 0);
    assert.equal((await transport.send(input)).data.createPost.post.id, 'draft-1');
    assert.equal(await verify(), true);
    assert.deepEqual(calls[0].variables, { input });
    assert.equal(calls[0].query, expectedCreate);
    assert.deepEqual(calls[1].variables, { postId: 'draft-1' });
    assert.equal(calls[1].query, expectedRead);
  }
});
test('invalid schedule, channel, media or unreviewed metadata fails before transport', async () => {
  const { input, calls, transport } = fixture();
  for (const patch of [{ saveToDraft: false }, { mode: 'shareNow' }, { dueAt: 'tomorrow' }, { channelId: 'c'.repeat(24) }, { schedulingType: 'automatic' }, { assets: [{video:{url:'https://other.example/test.mp4'}}] }, { metadata: {youtube:{...input.metadata.youtube,privacy:'private'}} }]) await assert.rejects(transport.send({...input,...patch}));
  assert.equal(calls.length, 0);
});
test('readback rejects scheduled, sent, transformed or incomplete media and changed disclosure metadata', async () => {
  const cases = [{status:'sent'}, {dueAt:'tomorrow'}, {schedulingType:'automatic'}, {channelService:'tiktok'}, {sharedNow:true}, {assets:[{type:'video',status:'processing',source,mimeType:'video/mp4'}]}, {assets:[{type:'video',status:'ready',source:'https://other.example/transcoded.mp4',mimeType:'video/mp4'}]}, {assets:[]}, {text:'changed'}];
  for (const patch of cases) { const f=fixture(); Object.assign(f.post,patch); assert.equal(await f.verify(),false); assert.equal(f.calls.length,1); }
  for (const service of ['youtube', 'tiktok']) {
    const f = fixture(service); f.post.metadata.isAiGenerated = false; assert.equal(await f.verify(), false);
    assert.equal(f.calls.length, 1);
  }
  for (const patch of [{madeForKids:true},{privacy:'private'},{title:'changed'},{category:{categoryId:'28'}},{type:'video'}]) { const f=fixture(); Object.assign(f.post.metadata,patch); assert.equal(await f.verify(),false); }
});

test('plain drafts cannot be submitted and rejected or elevated receipts cannot confirm review', async () => {
  for (const service of ['youtube', 'tiktok']) {
    const f = fixture(service);
    await assert.rejects(f.transport.send({ ...f.input, needsApproval: false }), /Unsafe native draft transport payload/);
    assert.equal(f.calls.length, 0);
    for (const status of ['draft', 'scheduled', 'sent', 'rejected']) {
      const g = fixture(service);
      g.post.status = status;
      assert.equal(await g.verify(), false);
    }
    for (const action of ['approvePost', 'addPostToQueue', 'updatePostSchedule', 'publishPostNow', 'publishPostNext',
      'revertPostApprovalRequest', 'deletePost', 'updatePost', 'updatePostTags', 'unknown']) {
      const g = fixture(service);
      g.post.allowedActions.push(action);
      assert.equal(await g.verify(), false);
    }
  }
});

test('readback requires viewPost and permits only link and note actions alongside it', async () => {
  for (const service of ['youtube', 'tiktok']) {
    for (const [allowedActions, expected] of [
      [['viewPost', 'copyPostLink', 'addPostNote'], true],
      [['viewPost', 'copyPostLink'], true],
      [['viewPost', 'addPostNote'], true],
      [['copyPostLink', 'addPostNote'], false],
      [[], false],
      [undefined, false],
    ]) {
      const f = fixture(service);
      f.post.allowedActions = allowedActions;
      assert.equal(await f.verify(), expected);
    }
  }
});

test('reject even empty query and fragment delimiters before sending reviewed media', async () => {
  for (const service of ['youtube', 'tiktok']) {
    for (const suffix of ['?', '#', '?#']) {
      const { transport, input, calls } = fixture(service);
      input.assets[0].video.url += suffix;
      assert.throws(() => transport.validate(input), /Unsafe draft source/);
      await assert.rejects(transport.send(input), /Unsafe draft source/);
      assert.equal(calls.length, 0);
    }
  }
});
