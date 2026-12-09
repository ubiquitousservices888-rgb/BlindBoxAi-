import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createNativeQueueReader } from '../lib/buffer-native-queue-reader.mjs';
import { BLINDBOXAI_SUPABASE_ORIGIN as origin } from '../lib/blindbox-supabase-boundary.mjs';

const video_url = origin + '/storage/v1/object/public/blindboxai-review-videos/media/review/fixture.v2.mp4';
const run = 'rv-' + createHash('sha256').update(video_url).digest('hex').slice(0, 16);
const row = { research_run_id: run, video_url, title: 'Collector guide', vertical: 'pokemon_tcg', size_bytes: 1024, duration_seconds: 20, width: 720, height: 1280, status: 'ready_for_review', approved_at: null, publishing_at: null, published_at: null, published_channels: [], buffer_post_ids: {}, public_urls: {}, updated_at: '2026-12-01T00:00:00Z' };
const secondUrl = video_url.replace('fixture.v2.mp4', 'another-guide.mp4');
const secondRun = 'rv-' + createHash('sha256').update(secondUrl).digest('hex').slice(0, 16);
const secondRow = { ...row, research_run_id: secondRun, video_url: secondUrl, title: 'Another guide' };
function fixture(rows = [row], status = 200, expectedRun = run) {
  const calls = [];
  const read = createNativeQueueReader({ url: origin, serviceKey: 'fixture', fetchImpl: async (url, req) => {
    calls.push(url);
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, '/rest/v1/review_video_queue');
    assert.equal(req.method, 'GET');
    assert.equal(req.redirect, 'error');
    assert.equal(req.cache, 'no-store');
    assert.equal(req.headers.Authorization, 'Bearer fixture');
    assert.equal(req.headers.apikey, 'fixture');
    assert.equal(url.searchParams.get('research_run_id'), 'eq.' + expectedRun);
    assert.deepEqual(url.searchParams.get('select').split(','), [
      'research_run_id', 'video_url', 'title', 'vertical', 'size_bytes', 'duration_seconds', 'width', 'height',
      'status', 'approved_at', 'publishing_at', 'published_at', 'published_channels', 'buffer_post_ids', 'public_urls', 'updated_at',
    ]);
    assert.equal(url.searchParams.get('limit'), '2');
    return new Response(JSON.stringify(rows), { status });
  } });
  return { read, calls };
}
test('reads exactly one untouched candidate in one GET and does not attest rights', async () => {
  const { read, calls } = fixture();
  const result = await read(run);
  assert.equal(result.videoUrl, video_url);
  assert.equal(result.run, run);
  assert.equal(result.rightsCleared, undefined);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(calls.length, 1);
});
test('uses a different valid caller run and rejects a stale response for it', async () => {
  const { read, calls } = fixture([secondRow], 200, secondRun);
  assert.notEqual(secondRun, run);
  const result = await read(secondRun);
  assert.deepEqual([result.run, result.videoUrl, result.title], [secondRun, secondUrl, secondRow.title]);
  assert.equal(calls.length, 1);
  await assert.rejects(fixture([row], 200, secondRun).read(secondRun), /legacy approval or publication state/);
});
test('rejects a publication timestamp or a missing marker on otherwise eligible rows', async () => {
  for (const published_at of [row.updated_at, undefined]) {
    await assert.rejects(fixture([{ ...row, published_at }]).read(run), /legacy approval or publication state/);
  }
});
test('rejects other project, invalid run, missing or ambiguous row, HTTP errors', async () => {
  assert.throws(() => createNativeQueueReader({ url: 'https://other.supabase.co', serviceKey: 'fixture' }));
  const { read, calls } = fixture();
  await assert.rejects(read('rv-unsafe'));
  assert.equal(calls.length, 0);
  for (const rows of [[], [row, row], null]) await assert.rejects(fixture(rows).read(run));
  await assert.rejects(fixture([row], 403).read(run));
});
test('blocks all historical publication state and malformed metadata', async () => {
  for (const patch of [{ status: 'approved' }, { status: 'publishing' }, { status: 'published' }, { approved_at: row.updated_at }, { publishing_at: row.updated_at }, { buffer_post_ids: { youtube: 'receipt' } }, { public_urls: { tiktok: 'receipt' } }, { published_channels: ['youtube'] }, { buffer_post_ids: null }, { video_url: video_url + '?changed=1' }, { video_url: video_url.replace('fixture', 'other') }, { research_run_id: 'rv-0000000000000000' }, { size_bytes: 33554433 }, { duration_seconds: 181 }, { width: 1920 }, { updated_at: 'invalid' }]) {
    await assert.rejects(fixture([{ ...row, ...patch }]).read(run));
  }
});

test('accepts the live Postgres numeric string representation without broad coercion', async () => {
  assert.equal((await fixture([{ ...row, duration_seconds: '15.34839' }]).read(run)).durationSeconds, 15.34839);
  for (const duration_seconds of ['181', '0', 'NaN', '1e1', ' 20 ', '', true, null]) {
    await assert.rejects(fixture([{ ...row, duration_seconds }]).read(run));
  }
});

test('native candidate must meet the existing Shorts aspect ratio and quality floor', async () => {
  for (const patch of [{width:720,height:1080},{width:720,height:1600},{width:180,height:320},{duration_seconds:0.5}]) {
    await assert.rejects(fixture([{...row,...patch}]).read(run), /YouTube Short/);
  }
  for (const [width,height] of [[720,720],[720,1280],[1080,1920]]) {
    const actual = await fixture([{...row,width,height}]).read(run);
    assert.deepEqual([actual.width,actual.height],[width,height]);
  }
});
