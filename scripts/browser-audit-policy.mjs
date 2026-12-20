export function browserRequestAllowed(raw, method, policy) {
  try {
    if (method !== "GET" && method !== "HEAD") return false;
    const u = new URL(raw);
    if (u.origin !== "https://www.blindboxai.com") return false;
    if (u.origin !== new URL(policy.site).origin) return false;
    if (u.username || u.password || u.port) return false;
    if (u.search || u.hash) return false;
    if (raw !== u.origin + u.pathname) return false;
    if ([...u.pathname].some(c => !"abcdefghijklmnopqrstuvwxyz0123456789_-/".includes(c))) return false;
    if (/^\/(?:api|owner|admin|auth|account|checkout|login|dashboard)/i.test(u.pathname)) return false;
    const scope = policy.auditScope;
    return scope.routes.includes(u.pathname) ||
      scope.discoverPrefixes.some(prefix =>
        ["/series/", "/tools/buy-or-pass/", "/price/"].includes(prefix) &&
        u.pathname.startsWith(prefix) &&
        u.pathname.length > prefix.length
      );
  } catch {
    return false;
  }
}

export function maxRoutesFromPolicy(policy) {
  const raw = Number(policy?.auditScope?.maxDiscoveredRoutes ?? 12);
  if (!Number.isInteger(raw) || raw < 1 || raw > 25) {
    throw new Error("auditScope.maxDiscoveredRoutes must be an integer from 1 to 25.");
  }
  return raw;
}

export function validatePolicy(policy) {
  if (policy?.site !== "https://www.blindboxai.com") {
    throw new Error("Policy must target canonical https://www.blindboxai.com");
  }
  if (policy?.defaultMode !== "read_only") throw new Error("Policy defaultMode must be read_only");
  if (!Array.isArray(policy?.ownerApprovalRequired) || policy.ownerApprovalRequired.length === 0) {
    throw new Error("ownerApprovalRequired cannot be empty");
  }
  if (!Array.isArray(policy?.neverStore) || policy.neverStore.length === 0) {
    throw new Error("neverStore cannot be empty");
  }
  if (!Array.isArray(policy?.auditScope?.routes) || !policy.auditScope.routes.includes("/ask")) {
    throw new Error("Audit routes must include /ask");
  }
  if (!Array.isArray(policy?.auditScope?.discoverPrefixes) || policy.auditScope.discoverPrefixes.length === 0) {
    throw new Error("auditScope.discoverPrefixes cannot be empty");
  }
  if (!Array.isArray(policy?.auditScope?.checks) || policy.auditScope.checks.length === 0) {
    throw new Error("Audit checks cannot be empty");
  }
  if (!Array.isArray(policy?.affiliateChecks?.allowedOutboundHosts) || policy.affiliateChecks.allowedOutboundHosts.length === 0) {
    throw new Error("affiliateChecks.allowedOutboundHosts cannot be empty");
  }
  if (!Array.isArray(policy?.affiliateChecks?.requiredQueryParameters) || policy.affiliateChecks.requiredQueryParameters.length === 0) {
    throw new Error("affiliateChecks.requiredQueryParameters cannot be empty");
  }
  if (!Array.isArray(policy?.affiliateChecks?.preferredTrackingParameters)) {
    throw new Error("affiliateChecks.preferredTrackingParameters must be an array");
  }
  maxRoutesFromPolicy(policy);
  return true;
}

// Document-only navigation is intentional: even GET subresources may have
// side effects. Count rejected reads separately from rejected non-read methods.
export function createReadOnlyRouteHandler(policy, counts, timeout) {
  return async route => {
    const request = route.request();
    const method = request.method();
    const read = method === "GET" || method === "HEAD";
    if (!read || !request.isNavigationRequest() ||
        request.resourceType() !== "document" ||
        !browserRequestAllowed(request.url(), method, policy)) {
      if (read) counts.blockedReadRequests += 1;
      else counts.blockedWriteRequests += 1;
      await route.abort("blockedbyclient");
      return;
    }
    try {
      const response = await route.fetch({ maxRedirects: 0, timeout: timeout() });
      try {
        if (response.status() >= 300 && response.status() < 400) {
          await route.abort("blockedbyclient");
        } else {
          await route.fulfill({ response });
        }
      } finally {
        await response.dispose();
      }
    } catch {
      await route.abort("blockedbyclient").catch(() => {});
    }
  };
}
