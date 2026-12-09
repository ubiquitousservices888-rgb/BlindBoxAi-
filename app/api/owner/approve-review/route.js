export function POST() {
  return Response.json({ error: 'Legacy owner action retired. Review drafts in Buffer.' }, {
    status: 410,
    headers: { 'Cache-Control': 'no-store' },
  });
}
