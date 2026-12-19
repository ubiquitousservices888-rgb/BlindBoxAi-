import { assertBlindBoxSupabaseOrigin } from './blindbox-supabase-boundary.mjs';
import { createHash } from 'node:crypto';
import { assertYoutubeShortsMetadata } from './review-shorts-eligibility.mjs';

const FIELDS = 'research_run_id,video_url,title,vertical,size_bytes,duration_seconds,width,height,status,approved_at,publishing_at,published_at,published_channels,buffer_post_ids,public_urls,updated_at';
const RUN = /^rv-[a-f0-9]{16}$/;
const MAX_MEDIA_BYTES = 32 * 1024 * 1024;
const emptyMap = value => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0;

// Read-only candidate lookup. A queue record is not rights evidence, a claim,
// or permission to send. The caller must independently fence legacy writers.
export function createNativeQueueReader({ url, serviceKey, fetchImpl = fetch }) {
  const origin = assertBlindBoxSupabaseOrigin(url);
  if (typeof serviceKey !== 'string' || !serviceKey.trim() || typeof fetchImpl !== 'function') throw new Error('Trusted queue reader configuration required');
  return async function readCandidate(run) {
    if (typeof run !== 'string' || !RUN.test(run)) throw new Error('Exact queue run required');
    const target = new URL('/rest/v1/review_video_queue', origin);
    target.search = new URLSearchParams({ select: FIELDS, research_run_id: `eq.${run}`, limit: '2' }).toString();
    const response = await fetchImpl(target, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`Queue candidate lookup HTTP ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length !== 1) throw new Error('Exact queue candidate unavailable');
    const row = rows[0];
    if (row?.research_run_id !== run || row.status !== 'ready_for_review' || row.approved_at !== null || row.publishing_at !== null || row.published_at !== null ||
        !Array.isArray(row.published_channels) || row.published_channels.length || !emptyMap(row.buffer_post_ids) || !emptyMap(row.public_urls)) {
      throw new Error('Queue candidate has legacy approval or publication state');
    }
    const media = new URL(row.video_url);
    if (media.href !== row.video_url || media.origin !== origin || media.username || media.password || media.search || media.hash ||
        !/^\/storage\/v1\/object\/public\/blindboxai-review-videos\/media\/review\/[A-Za-z0-9._-]+\.mp4$/i.test(media.pathname) ||
        'rv-' + createHash('sha256').update(row.video_url).digest('hex').slice(0, 16) !== run) {
      throw new Error('Queue media identity mismatch');
    }
    const durationSeconds = typeof row.duration_seconds === 'string' && /^\d+(?:\.\d+)?$/.test(row.duration_seconds)
      ? Number(row.duration_seconds) : row.duration_seconds;
    if (typeof row.title !== 'string' || !row.title.trim() || typeof row.vertical !== 'string' || !row.vertical.trim() ||
        !Number.isSafeInteger(row.size_bytes) || row.size_bytes < 1 || row.size_bytes > MAX_MEDIA_BYTES ||
        !Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 180 ||
        ![row.width, row.height].every(n => Number.isSafeInteger(n) && n > 0) || row.width > row.height ||
        typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))) throw new Error('Invalid queue candidate metadata');
    assertYoutubeShortsMetadata({ durationSeconds, width: row.width, height: row.height });
    return Object.freeze({ run, videoUrl: row.video_url, title: row.title, vertical: row.vertical, sizeBytes: row.size_bytes,
      durationSeconds, width: row.width, height: row.height, updatedAt: row.updated_at });
  };
}
