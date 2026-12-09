import { assertOwnerCode } from '../../../../lib/evidence.js';
import { handoffProductionDraft } from '../../../../lib/buffer-native-production.mjs';

export const runtime = 'nodejs';
export const maxDuration = 300;

function reply(body, status) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', Vary: 'Authorization' } });
}

export async function POST(request) {
  const authorization = request.headers.get('authorization') || '';
  try {
    if (!authorization.startsWith('Bearer ')) throw new Error('Unauthorized');
    assertOwnerCode(authorization.slice(7));
  } catch {
    return reply({ error: 'Unauthorized' }, 401);
  }
  const selector = await request.json().catch(() => null);
  if (!selector || Object.keys(selector).sort().join(',') !== 'run,service' ||
      typeof selector.run !== 'string' || !/^rv-[a-f0-9]{16}$/.test(selector.run) ||
      !['youtube', 'tiktok'].includes(selector.service)) {
    return reply({ error: 'Select an exact review run and destination.' }, 400);
  }
  try {
    const result = await handoffProductionDraft(selector);
    if (result.state !== 'AWAITING_OWNER') {
      return reply({
        error: 'Reconcile the existing draft in Buffer before requesting another handoff.',
        ...(result.id ? { id: result.id } : {}),
      }, 409);
    }
    return reply({ state: result.state, id: result.id, published: false }, 201);
  } catch (error) {
    if (error?.code === 'DRAFT_CHECKPOINT_FAILED' && /^[A-Za-z0-9_-]{1,200}$/.test(error.observedPostId ?? '')) {
      return reply({ error: 'Draft receipt requires reconciliation in Buffer.', id: error.observedPostId }, 409);
    }
    return reply({ error: 'Draft handoff could not be verified. Check the evidence and Buffer before retrying.' }, 503);
  }
}
