// Read-only destination binding for the native Buffer draft helper. The caller
// must supply owner-approved server configuration, never browser input. This
// does not establish a plan's approval capabilities or posting permissions.
const BUFFER_API = 'https://api.buffer.com';
const ID = /^[a-f0-9]{24}$/;
const YOUTUBE_ID = /^UC[A-Za-z0-9_-]{22}$/;
const TIKTOK_LINK = /^https:\/\/(?:www\.)?tiktok\.com\/@[A-Za-z0-9._]+\/?$/;

function tiktokIdentity(value) {
  if (typeof value !== 'string' || !TIKTOK_LINK.test(value)) return null;
  return new URL(value).pathname.replace(/\/$/, '').toLowerCase();
}

export function createNativeBufferChannelVerifier({ token, organizationId, youtube, tiktok, fetchImpl = fetch }) {
  if (typeof token !== 'string' || !token.trim() || !ID.test(organizationId ?? '') ||
      !ID.test(youtube?.id ?? '') || !YOUTUBE_ID.test(youtube?.serviceId ?? '') ||
      !ID.test(tiktok?.id ?? '') || !tiktokIdentity(tiktok?.externalLink) ||
      youtube.id === tiktok.id || typeof fetchImpl !== 'function') {
    throw new Error('Trusted Buffer destination configuration required');
  }
  const pins = Object.freeze({
    [youtube.id]: Object.freeze({ service: 'youtube', identity: youtube.serviceId }),
    [tiktok.id]: Object.freeze({ service: 'tiktok', identity: tiktokIdentity(tiktok.externalLink) }),
  });
  async function read(query, variables = {}) {
    const response = await fetchImpl(BUFFER_API, {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) throw new Error('Buffer destination lookup HTTP ' + response.status);
    const result = await response.json();
    if (!result?.data || (result.errors != null && (!Array.isArray(result.errors) || result.errors.length))) {
      throw new Error('Unverified Buffer destination response');
    }
    return result.data;
  }
  return async ({ destination, channelId } = {}) => {
    const pin = typeof destination === 'string' && Object.hasOwn(pins, destination) ? pins[destination] : null;
    if (!pin || destination !== channelId) throw new Error('Unauthorized Buffer destination');
    const account = await read('query Organizations { account { organizations { id } } }');
    const orgs = account?.account?.organizations;
    if (!Array.isArray(orgs) || orgs.filter(org => org?.id === organizationId).length !== 1) {
      throw new Error('Unverified Buffer organization');
    }
    const data = await read('query Channels($organizationId: OrganizationId!) { channels(input: { organizationId: $organizationId, filter: { isLocked: false } }) { id service serviceId externalLink allowedActions isLocked isDisconnected } }', { organizationId });
    // Check both pins on every read, including the last pre-send check.
    // Read access alone cannot establish approval policy. The independent
    // signed fence must also attest both channel policies for this producer.
    for (const [id, expected] of Object.entries(pins)) {
      const matches = Array.isArray(data.channels) ? data.channels.filter(channel => channel?.id === id) : [];
      const channel = matches[0];
      const identity = expected.service === 'youtube' ? channel?.serviceId : tiktokIdentity(channel?.externalLink);
      const actions = channel?.allowedActions;
      if (matches.length !== 1 || channel.service !== expected.service || channel.isLocked !== false ||
          channel.isDisconnected !== false || identity !== expected.identity ||
          !Array.isArray(actions) || !actions.includes('viewChannel') || !actions.includes('readUpdates') ||
          actions.some(action => !['viewChannel', 'readUpdates', 'viewPublish', 'viewUpdates', 'viewInsights',
            'viewComments', 'viewDms', 'viewCapabilities'].includes(action))) {
        throw new Error('Unverified Buffer producer or destination');
      }
    }
    return { verified: true, authorized: true, channelId: destination, organizationId, service: pin.service };
  };
}
