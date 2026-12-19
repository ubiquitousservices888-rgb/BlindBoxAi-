import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNativeBufferChannelVerifier } from '../lib/buffer-native-channel-binding.mjs';

const org = 'a'.repeat(24), yt = 'b'.repeat(24), tt = 'c'.repeat(24);
const serviceId = 'UC' + 'X'.repeat(22);
const externalLink = 'https://tiktok.com/@approved.test';
const options = { token: 'test-only', organizationId: org, youtube: { id: yt, serviceId }, tiktok: { id: tt, externalLink } };
const channels = [
  { id: yt, service: 'youtube', serviceId, isLocked: false, isDisconnected: false, allowedActions: ['viewChannel','readUpdates'] },
  { id: tt, service: 'tiktok', externalLink, isLocked: false, isDisconnected: false, allowedActions: ['viewChannel','readUpdates'] },
];
function fixture({ organizations = [{ id: org }], records = channels, errors, status = 200 } = {}) {
  const calls = [];
  const verify = createNativeBufferChannelVerifier({ ...options, fetchImpl: async (url, request) => {
    const body = JSON.parse(request.body);
    calls.push(body);
    assert.equal(url, 'https://api.buffer.com');
    assert.equal(request.method, 'POST');
    assert.equal(request.cache, 'no-store');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.Authorization, 'Bearer test-only');
    const organizationsQuery = 'query Organizations { account { organizations { id } } }';
    const channelsQuery = 'query Channels($organizationId: OrganizationId!) { channels(input: { organizationId: $organizationId, filter: { isLocked: false } }) { id service serviceId externalLink allowedActions isLocked isDisconnected } }';
    assert.ok([organizationsQuery, channelsQuery].includes(body.query), 'unexpected Buffer operation');
    assert.deepEqual(body.variables, body.query === organizationsQuery ? {} : { organizationId: org });
    return new Response(JSON.stringify({ data: body.query === organizationsQuery ? { account: { organizations } } : { channels: records }, ...(errors ? { errors } : {}) }), { status });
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
  for (const channel of channels) {
    const identityMismatch = channel.service === 'youtube' ? { serviceId: 'wrong' } : { externalLink: 'https://tiktok.com/@different' };
    const patches = [{ service: 'facebook' }, identityMismatch, { isLocked: true }, { isDisconnected: true }, { isLocked: undefined }, { isDisconnected: undefined }];
    for (const records of [[], [channel, channel], ...patches.map(patch => [{ ...channel, ...patch }])]) {
      await assert.rejects(fixture({ records }).verify({ destination: channel.id, channelId: channel.id }));
    }
  }
});

test('producer requires exactly the two read actions on both pinned channels', async () => {
  for (const id of [yt, tt]) {
    for (const allowedActions of [undefined, [], ['viewChannel'], ['readUpdates'], ['readUpdates', 'scheduleUpdates'], ...['scheduleUpdates', 'approvePosts',
      'manageChannelSettings', 'viewDms', 'viewInsights', 'viewPublish', 'viewUpdates', 'viewComments', 'viewCapabilities', 'futurePermission'].map(action => ['viewChannel', 'readUpdates', action])]) {
      const records = channels.map(row => row.id === id ? { ...row, allowedActions } : row);
      await assert.rejects(fixture({ records }).verify({ destination: yt, channelId: yt }), /producer/);
    }
  }
});
