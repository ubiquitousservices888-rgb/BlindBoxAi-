import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeBufferChannelVerifier } from '../lib/buffer-native-channel-binding.mjs';

const org = 'a'.repeat(24), yt = 'b'.repeat(24), tt = 'c'.repeat(24);
const serviceId = 'UC' + 'X'.repeat(22);
const externalLink = 'https://tiktok.com/@approved.test';
const options = { token: 'test-only', organizationId: org, youtube: { id: yt, serviceId }, tiktok: { id: tt, externalLink } };
const channels = [
  { id: yt, service: 'youtube', serviceId, isLocked: false, isDisconnected: false },
  { id: tt, service: 'tiktok', externalLink, isLocked: false, isDisconnected: false },
];
function fixture({ organizations = [{ id: org }], records = channels, errors, status = 200 } = {}) {
  const calls = [];
  const verify = createNativeBufferChannelVerifier({ ...options, fetchImpl: async (url, request) => {
    const body = JSON.parse(request.body);
    calls.push(body);
    assert.equal(url, 'https://api.buffer.com');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, 'Bearer test-only');
    assert.match(body.query, /^query /);
    if (body.query.includes('Channels(')) assert.deepEqual(body.variables, { organizationId: org });
    return new Response(JSON.stringify({ data: body.query.includes('Organizations') ? { account: { organizations } } : { channels: records }, ...(errors ? { errors } : {}) }), { status });
  } });
  return { verify, calls };
}

test('binds both exact approved destinations via authenticated read-only queries', async () => {
  const { verify, calls } = fixture();
  for (const [id, service] of [[yt, 'youtube'], [tt, 'tiktok']]) {
    assert.deepEqual(await verify({ destination: id, channelId: id }), { verified: true, authorized: true, channelId: id, organizationId: org, service });
  }
  assert.equal(calls.length, 4);
});
test('rejects invalid configuration and unapproved or mismatched IDs before network', async () => {
  assert.throws(() => createNativeBufferChannelVerifier({ ...options, tiktok: { id: yt, externalLink } }));
  const { verify, calls } = fixture();
  for (const id of ['d'.repeat(24), '__proto__', 'constructor']) await assert.rejects(verify({ destination: id, channelId: id }));
  await assert.rejects(verify({ destination: yt, channelId: tt }));
  assert.equal(calls.length, 0);
});
test('rejects missing/duplicate organization and provider errors', async () => {
  for (const config of [{ organizations: [] }, { organizations: [{ id: org }, { id: org }] }, { errors: [{ message: 'denied' }] }, { status: 403 }]) {
    await assert.rejects(fixture(config).verify({ destination: yt, channelId: yt }));
  }
});
test('rejects duplicates, wrong platform or identity, locked/disconnected and missing flags', async () => {
  for (const records of [[], [channels[0], channels[0]], ...[{ service: 'facebook' }, { serviceId: 'wrong' }, { isLocked: true }, { isDisconnected: true }, { isLocked: undefined }].map(patch => [{ ...channels[0], ...patch }])]) {
    await assert.rejects(fixture({ records }).verify({ destination: yt, channelId: yt }));
  }
  await assert.rejects(fixture({ records: [{ ...channels[1], externalLink: 'https://tiktok.com/@different' }] }).verify({ destination: tt, channelId: tt }));
});
