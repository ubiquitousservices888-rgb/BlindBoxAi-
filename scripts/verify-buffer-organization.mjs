import { pathToFileURL } from "node:url";

// This read proves organization access only, never permission to create posts.
export async function verifyOrganization({ token, organizationId, fetchImpl = fetch }) {
  if (typeof token !== "string" || !token.trim()) return "BUFFER_API_TOKEN_MISSING";
  if (organizationId == null || (typeof organizationId === "string" && !organizationId.trim())) return "BUFFER_ORGANIZATION_ID_MISSING";
  if (typeof organizationId !== "string" || !/^[a-f0-9]{24}$/.test(organizationId)) return "BUFFER_ORGANIZATION_ID_INVALID";
  try {
    const response = await fetchImpl("https://api.buffer.com", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "query GetOrganizations { account { organizations { id } } }" }),
    });
    if (response.status === 401) return "AUTHENTICATION_FAILED";
    if (response.status === 403) return "ACCESS_DENIED";
    if (response.status === 429) return "RATE_LIMITED";
    if (response.status !== 200 || response.redirected) return "HTTP_FAILURE";
    const body = await response.json();
    if (body.errors != null && (!Array.isArray(body.errors) || body.errors.length)) return "GRAPHQL_FAILURE";
    const orgs = body.data?.account?.organizations;
    if (!Array.isArray(orgs) || orgs.filter(org => org?.id === organizationId).length !== 1) return "ORGANIZATION_UNVERIFIED";
    return "ACCESS_VERIFIED";
  } catch {
    return "REQUEST_FAILED";
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = await verifyOrganization({
    token: process.env.BUFFER_API_TOKEN, organizationId: process.env.BUFFER_ORGANIZATION_ID,
  });
  console.log("BUFFER_ORGANIZATION: " + result);
  if (result !== "ACCESS_VERIFIED") process.exitCode = 1;
}
