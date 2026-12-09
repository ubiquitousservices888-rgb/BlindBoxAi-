import { createHash, randomBytes } from 'node:crypto';
import { assertBlindBoxSupabaseOrigin } from './blindbox-supabase-boundary.mjs';

// Inactive until the reviewed schema is applied and every publishing path uses
// this claim boundary. Server-side credentials only; no environment fallback.
// A role claim is only a local fail-fast check, never authentication: the Data
// API must verify the JWT and PostgreSQL must enforce the dedicated role grants.
function jwtRole(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))?.role ?? null; }
  catch { return null; }
}
export function createBufferDraftLedger({ url, apiKey, claimWriterToken, lookupKey, fetchImpl = fetch }) {
  const origin = assertBlindBoxSupabaseOrigin(url);
  if (typeof apiKey !== 'string' || !apiKey.trim() ||
      (!apiKey.startsWith('sb_publishable_') && jwtRole(apiKey) !== 'anon') ||
      jwtRole(claimWriterToken) !== 'blindboxai_native_claim_writer' ||
      typeof lookupKey !== 'string' || (!lookupKey.startsWith('sb_secret_') && jwtRole(lookupKey) !== 'service_role') ||
      [apiKey, claimWriterToken].includes(lookupKey) || apiKey === claimWriterToken || typeof fetchImpl !== 'function') throw new Error('Dedicated ledger writer credential required');
  const endpoint = new URL('/rest/v1/buffer_native_draft_claims', origin);
  function validate(key, identity, id) {
    if (typeof key !== 'string' || typeof identity !== 'string' ||
        !/^[a-f0-9]{64}$/.test(key) || !/^[a-f0-9]{64}$/.test(identity) ||
        (id !== undefined && (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(id)))) {
      throw new Error('Invalid ledger identity');
    }
  }
  async function request(method, query, body, prefer, authorization) {
    const readOnly = method === 'GET';
    if (!readOnly && (typeof authorization !== 'string' || !/^[a-f0-9]{64}$/.test(authorization))) throw new Error('Claim authorization required');
    const target = new URL(endpoint);
    for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value);
    const response = await fetchImpl(target, {
      method, redirect: 'error', signal: AbortSignal.timeout(12000), cache: 'no-store',
      headers: { apikey: readOnly ? lookupKey : apiKey, Authorization: `Bearer ${readOnly ? lookupKey : claimWriterToken}`, 'Content-Type': 'application/json',
        ...(!readOnly ? { 'x-blindbox-claim-capability': authorization } : {}),
        ...(prefer ? { Prefer: prefer } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok || response.redirected || (response.url && response.url !== target.href)) throw new Error(`Draft ledger HTTP ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length > 1) throw new Error('Ambiguous ledger response');
    return rows;
  }
  const filter = (key, identity) => ({ claim_key: `eq.${key}`, identity: `eq.${identity}`, select: 'claim_key,identity,observed_post_id,confirmed' });
  const matches = (row, key, identity) => row?.claim_key === key && row.identity === identity;
  async function lookup({ key, identity }) {
    validate(key, identity);
    const rows = await request('GET', { claim_key: `eq.${key}`, select: 'claim_key,identity,observed_post_id' });
    if (!rows.length) return null;
    const row = rows[0];
    if (row?.claim_key !== key || !/^[a-f0-9]{64}$/.test(row?.identity ?? '')) throw new Error('Invalid persisted claim');
    if (row.observed_post_id !== null && (typeof row.observed_post_id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(row.observed_post_id))) throw new Error('Invalid persisted draft receipt');
    return { identity: row.identity, ...(row.identity === identity && row.observed_post_id ? { id: row.observed_post_id } : {}) };
  }
  return {
    lookup,
    async claim({ key, identity }) {
      validate(key, identity);
      const authorization = randomBytes(32).toString('hex');
      const capability_hash = createHash('sha256').update(authorization, 'utf8').digest('hex');
      const rows = await request('POST', { on_conflict: 'claim_key', select: 'claim_key,identity,observed_post_id,confirmed' },
        { claim_key: key, identity, capability_hash }, 'resolution=ignore-duplicates,return=representation', authorization);
      if (rows.length) {
        if (!matches(rows[0], key, identity) || rows[0].confirmed !== false || rows[0].observed_post_id !== null) throw new Error('Unverified new claim');
        return { identity, acquired: true, authorization };
      }
      const existing = await lookup({ key, identity });
      if (!existing) throw new Error('Missing persisted claim');
      return { ...existing, acquired: false };
    },
    async observe({ key, identity, id, authorization }) {
      validate(key, identity, id);
      if (id === undefined) throw new Error('Missing provider receipt');
      const rows = await request('PATCH', { ...filter(key, identity), confirmed: 'eq.false',
        or: `(observed_post_id.is.null,observed_post_id.eq.${id})` }, { observed_post_id: id }, 'return=representation', authorization);
      if (!matches(rows[0], key, identity) || rows[0].observed_post_id !== id || rows[0].confirmed !== false) throw new Error('Unverified receipt checkpoint');
    },
    async confirm({ key, identity, id, authorization }) {
      validate(key, identity, id);
      if (id === undefined) throw new Error('Missing provider receipt');
      const rows = await request('PATCH', { ...filter(key, identity), observed_post_id: `eq.${id}`, confirmed: 'eq.false' },
        { confirmed: true }, 'return=representation', authorization);
      if (!matches(rows[0], key, identity) || rows[0].observed_post_id !== id || rows[0].confirmed !== true) throw new Error('Unverified receipt confirmation');
    },
  };
}
