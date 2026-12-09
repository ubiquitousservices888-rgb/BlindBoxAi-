import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(supabaseUrl, serviceRole, { auth: { persistSession: false } });

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", "access-control-allow-origin": "*" } });
}

async function handleFeed() {
  const { data, error } = await db.from("published_collectible_videos")
    .select("research_run_id,title,vertical,video_url,channels,campaign_id,status,published_at")
    .in("status", ["published", "partial"])
    .order("published_at", { ascending: false })
    .limit(12);
  if (error) return json({ error: "Video feed unavailable" }, 500);
  return json({ ok: true, items: data || [] });
}

Deno.serve(async (req: Request) => {
  if (req.method === "HEAD") {
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store", "X-BlindBox-Legacy-Publishing": "retired-v1" },
    });
  }
  if (req.method === "GET") return handleFeed();
  if (req.method === "POST") return json({ error: "Legacy publication writes retired" }, 410);
  return json({ error: "Method not allowed" }, 405);
});
