const API = 'https://api.github.com/repos/ubiquitousservices888-rgb/BlindBoxAi-';
const WORKFLOWS = Object.freeze([
  [357788361, '.github/workflows/publish-approved-reviews.yml'],
  [350417525, '.github/workflows/manual-reviewed-video.yml'],
  [374487688, '.github/workflows/hair-salon-owner-approval.yml'],
  [330594288, '.github/workflows/autonomous-video.yml'],
  [369965348, '.github/workflows/owner-blue-live-verify-once.yml'],
  [341546643, '.github/workflows/autonomous-affiliate-loop.yml'],
]);
const UNFINISHED = Object.freeze(['queued', 'in_progress', 'waiting', 'pending', 'requested']);

// One necessary retirement proof, not the entire legacy fence: callers must
// also verify retired application/CLI/Edge Function paths and deployed revision.
// No mutations or token exposure. Any missing or uncertain evidence denies.
export function createLegacyWorkflowQuiescenceVerifier({ token, fetchImpl = fetch } = {}) {
  if (typeof token !== 'string' || !token.trim() || typeof fetchImpl !== 'function') throw new Error('Authenticated legacy workflow reader required');
  async function read(path) {
    const url = API + path;
    const response = await fetchImpl(url, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(12000),
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (!response.ok || response.redirected || (response.url && response.url !== url)) throw new Error('Legacy workflow evidence unavailable');
    return response.json();
  }
  async function disabled(id, path) {
    const workflow = await read('/actions/workflows/' + id);
    return workflow?.id === id && workflow.path === path && workflow.state === 'disabled_manually';
  }
  return async function verifyLegacyWorkflows() {
    try {
      for (const [id, path] of WORKFLOWS) {
        if (!await disabled(id, path)) return false;
        for (const status of UNFINISHED) {
          const result = await read('/actions/workflows/' + id + '/runs?status=' + status + '&per_page=1');
          if (result?.total_count !== 0 || !Array.isArray(result.workflow_runs) || result.workflow_runs.length !== 0) return false;
        }
      }
      // Recheck every workflow after all inventories. An external cutover lock
      // is still required to prevent reactivation after the final check.
      for (const [id, path] of WORKFLOWS) {
        if (!await disabled(id, path)) return false;
      }
      return true;
    } catch { return false; }
  };
}
