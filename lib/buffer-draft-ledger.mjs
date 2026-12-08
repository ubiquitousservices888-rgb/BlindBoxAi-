import { assertBlindBoxSupabaseOrigin } from './blindbox-supabase-boundary.mjs';

// Inactive until the reviewed schema is applied and every publishing path uses
// this claim boundary. Server-side credentials only; no environment fallback.
export function createBufferDraftLedger({ url, serviceKey, fetchImpl = fetch }) {
  const origin = assertBlindBoxSupabaseOrigin(url);
  if (typeof serviceKey !== 'string' || !serviceKey.trim()) throw new Error('Ledger server credential required');
  const endpoint = new URL('/rest/v1/buffer_native_draft_claims', origin);
  function validate(key, identity, id) {
    if (typeof key !== 'string' || typeof identity !== 'string' ||
        !/^[a-f0-9]{64}$/.test(key) || !/^[a-f0-9]{64}$/.test(identity) ||
        (id !== undefined && (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(id)))) {
      throw new Error('Invalid ledger identity');
    }
  }
  async function request(method, query, body, prefer) {
    const target = new URL(endpoint);
    for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value);
    const response = await fetchImpl(target, {
      method, redirect: 'error', signal: AbortSignal.timeout(12000), cache: 'no-store',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json',
        ...(prefer ? { Prefer: prefer } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`Draft ledger HTTP ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length > 1) throw new Error('Ambiguous ledger response');
    return rows;
  }
  const filter = (key, identity) => ({ claim_key: `eq.${key}`, identity: `eq.${identity}`, select: 'claim_key,identity,observed_post_id,confirmed' });
  const matches = (row, key, identity) => row?.claim_key === key && row.identity === identity;
  return {
    async lookup({ key, identity }) {
      validate(key, identity);
      const existing = await request('GET', { claim_key: `eq.${key}`, select: 'claim_key,identity' });
      if (!existing.length) return null;
      if (existing[0]?.claim_key !== key || !/^[a-f0-9]{64}$/.test(existing[0]?.identity ?? '')) throw new Error('Invalid persisted claim');
      return { identity: existing[0].identity };
    },
    async claim({ key, identity }) {
      validate(key, identity);
      const rows = await request('POST', { on_conflict: 'claim_key', select: 'claim_key,identity,observed_post_id,confirmed' },
        { claim_key: key, identity }, 'resolution=ignore-duplicates,return=representation');
      if (rows.length) {
        if (!matches(rows[0], key, identity) || rows[0].confirmed !== false || rows[0].observed_post_id !== null) throw new Error('Unverified new claim');
        return { identity, acquired: true };
      }
      const existing = await request('GET', { claim_key: `eq.${key}`, select: 'claim_key,identity' });
      if (existing[0]?.claim_key !== key || !/^[a-f0-9]{64}$/.test(existing[0]?.identity ?? '')) throw new Error('Missing persisted claim');
      return { identity: existing[0].identity, acquired: false };
    },
    async observe({ key, identity, id }) {
      validate(key, identity, id);
      if (id === undefined) throw new Error('Missing provider receipt');
      const rows = await request('PATCH', { ...filter(key, identity), confirmed: 'eq.false',
        or: `(observed_post_id.is.null,observed_post_id.eq.${id})` }, { observed_post_id: id }, 'return=representation');
      if (!matches(rows[0], key, identity) || rows[0].observed_post_id !== id || rows[0].confirmed !== false) throw new Error('Unverified receipt checkpoint');
    },
    async confirm({ key, identity, id }) {
      validate(key, identity, id);
      if (id === undefined) throw new Error('Missing provider receipt');
      const rows = await request('PATCH', { ...filter(key, identity), observed_post_id: `eq.${id}`, confirmed: 'eq.false' },
        { confirmed: true }, 'return=representation');
      if (!matches(rows[0], key, identity) || rows[0].observed_post_id !== id || rows[0].confirmed !== true) throw new Error('Unverified receipt confirmation');
    },
  };
}
