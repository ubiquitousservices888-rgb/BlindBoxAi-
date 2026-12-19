import { assertBlindBoxSupabaseOrigin } from './blindbox-supabase-boundary.mjs';

const RUN = /^rv-[a-f0-9]{16}$/;
const ID = /^[a-f0-9]{24}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const REF = /^[A-Za-z0-9._:/-]{8,240}$/;
const deny = () => { throw new Error('Native evidence store unavailable or invalid'); };

// The publisher and signing service consume only this read interface. Dedicated
// database writer roles (not the shared service role) own evidence insertion.
// No fallback to a browser payload, a cached approval, or a missing row.
export function createNativeEvidenceReader({ url, serviceKey, fetchImpl = fetch }) {
  const origin = assertBlindBoxSupabaseOrigin(url);
  if (typeof serviceKey !== 'string' || !serviceKey.trim() || typeof fetchImpl !== 'function') deny();
  async function read(table, fields, { run, destination } = {}) {
    if (typeof run !== 'string' || !RUN.test(run) || typeof destination !== 'string' || !ID.test(destination)) deny();
    const target = new URL('/rest/v1/' + table, origin);
    target.search = new URLSearchParams({ select: fields, run_id: 'eq.' + run, destination_id: 'eq.' + destination, limit: '2' }).toString();
    const response = await fetchImpl(target, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
      headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, Accept: 'application/json' },
    });
    if (!response.ok || response.redirected || (response.url && response.url !== target.href)) deny();
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length > 1) deny();
    if (!rows.length) return null;
    const row = rows[0];
    if (row?.run_id !== run || row.destination_id !== destination || typeof row.payload !== 'string' ||
        !row.payload || Buffer.byteLength(row.payload) > 65536 || typeof row.signature !== 'string' || !SIGNATURE.test(row.signature)) deny();
    return row;
  }
  return Object.freeze({
    async readDecision(selector) {
      const row = await read('buffer_native_review_decisions', 'run_id,destination_id,reviewer_id,payload,signature,revoked_at', selector);
      if (!row) return null;
      if (typeof row.reviewer_id !== 'string' || !REF.test(row.reviewer_id) ||
          (row.revoked_at !== null && (typeof row.revoked_at !== 'string' || !Number.isFinite(Date.parse(row.revoked_at))))) deny();
      return { reviewerId: row.reviewer_id, payload: row.payload, signature: row.signature, revoked: row.revoked_at !== null };
    },
    async readEvidence(selector) {
      const row = await read('buffer_native_clearances', 'run_id,destination_id,payload,signature', selector);
      return row ? { payload: row.payload, signature: row.signature } : null;
    },
  });
}
