const API = 'https://api.buffer.com';
const ID = /^[a-f0-9]{24}$/;
const CREATE = 'mutation CreateNativeDraft($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id status text channelId } } ... on MutationError { message } } }';
const READ = 'query ReadNativeDraft($postId: PostId!) { post(input: { id: $postId }) { id status text channelId channelService allowedActions dueAt sentAt externalLink sharedNow shareMode schedulingType assets { type status source mimeType } metadata { __typename ... on YoutubePostMetadata { title category { categoryId } madeForKids isAiGenerated privacy type } ... on TiktokPostMetadata { isAiGenerated } } } }';
const keys = (obj, expected) => obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).sort().join(',') === [...expected].sort().join(',');

// No scheduling, editing, publishing or retry mutation is exposed by this adapter.
// Its caller must enforce the durable claim, trusted evidence and legacy fence.
export function createNativeDraftTransport({ token, youtubeId, tiktokId, fetchImpl = fetch }) {
  if (typeof token !== 'string' || !token.trim() || !ID.test(youtubeId ?? '') || !ID.test(tiktokId ?? '') || youtubeId === tiktokId || typeof fetchImpl !== 'function') throw new Error('Native draft transport configuration required');
  const serviceFor = id => id === youtubeId ? 'youtube' : id === tiktokId ? 'tiktok' : null;
  function inspect(input) {
    const service = serviceFor(input?.channelId);
    const asset = input?.assets?.[0];
    const metadata = input?.metadata?.[service];
    if (!service || !keys(input, ['channelId','text','saveToDraft','needsApproval','mode','schedulingType','assets','metadata']) ||
        input.saveToDraft !== true || input.needsApproval !== true || input.mode !== 'addToQueue' || input.schedulingType !== 'notification' ||
        typeof input.text !== 'string' || !input.text.trim() || !Array.isArray(input.assets) || input.assets.length !== 1 ||
        !keys(asset, ['video']) || !keys(asset.video, ['url']) || typeof asset.video.url !== 'string' ||
        !keys(input.metadata, [service]) || typeof metadata?.isAiGenerated !== 'boolean') throw new Error('Unsafe native draft transport payload');
    const source = new URL(asset.video.url);
    if (source.href !== asset.video.url || source.origin !== 'https://lazzdoadoqzrzlarerfx.supabase.co' || source.search || source.hash || source.username || source.password || !/^\/storage\/v1\/object\/public\/blindboxai-review-videos\/media\/review\/[A-Za-z0-9._-]+\.mp4$/i.test(source.pathname)) throw new Error('Unsafe draft source');
    if (service === 'youtube' ? (!keys(metadata, ['title','categoryId','madeForKids','isAiGenerated']) || typeof metadata.title !== 'string' || !metadata.title.trim() || typeof metadata.categoryId !== 'string' || !/^\d+$/.test(metadata.categoryId) || typeof metadata.madeForKids !== 'boolean') : !keys(metadata, ['isAiGenerated'])) throw new Error('Unsupported draft metadata');
    return { service, metadata, source: source.href };
  }
  async function request(query, variables) {
    const response = await fetchImpl(API, { method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000), headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) });
    if (!response.ok || response.redirected || (response.url && response.url !== API + '/' && response.url !== API)) throw new Error('Unverified Buffer response');
    return response.json();
  }
  return Object.freeze({
    validate(input) { inspect(structuredClone(input)); return true; },
    async send(input) {
      const snapshot = structuredClone(input);
      inspect(snapshot);
      // Return the complete response so the caller can checkpoint an observed ID even on GraphQL errors.
      return request(CREATE, { input: snapshot });
    },
    async verify({ id, input, mediaUrl, expectedStatus }) {
      const snapshot = structuredClone(input);
      const { service, metadata, source } = inspect(snapshot);
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(id) || mediaUrl !== source || expectedStatus !== 'needs_approval') return false;
      const response = await request(READ, { postId: id });
      if (response?.errors != null && (!Array.isArray(response.errors) || response.errors.length)) return false;
      const post = response?.data?.post;
      const asset = post?.assets?.[0], stored = post?.metadata;
      if (!post || post.id !== id || post.status !== expectedStatus || post.text !== snapshot.text || post.channelId !== snapshot.channelId || post.channelService !== service || post.dueAt !== null || post.sentAt !== null || post.externalLink !== null || post.sharedNow !== false || post.shareMode !== 'addToQueue' || post.schedulingType !== 'notification' || !Array.isArray(post.assets) || post.assets.length !== 1 || asset?.status !== 'ready' || asset.type !== 'video' || asset.mimeType !== 'video/mp4' || asset.source !== source || stored?.isAiGenerated !== metadata.isAiGenerated) return false;
      // Unknown or elevated producer rights cannot confirm an owner-only review.
      const actions = post.allowedActions;
      if (!Array.isArray(actions) || !actions.includes('viewPost') ||
          actions.some(action => !['viewPost', 'copyPostLink', 'addPostNote', 'revertPostApprovalRequest', 'updatePost', 'deletePost', 'updatePostTags'].includes(action))) return false;
      // Transcoded/replaced sources cannot be equated to the approved bytes here.
      // A mismatch requires reconciliation, never another create.
      return service === 'youtube' ? stored.__typename === 'YoutubePostMetadata' && stored.title === metadata.title && stored.category?.categoryId === metadata.categoryId && stored.madeForKids === metadata.madeForKids && stored.privacy === 'public' && stored.type === 'short' : stored.__typename === 'TiktokPostMetadata';
    },
  });
}
