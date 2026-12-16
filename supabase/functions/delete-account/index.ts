// Supabase Edge Function: delete-account
// Deletes the signed-in user's data and auth account using the service role key.
// Deploy with: supabase functions deploy delete-account

import { createClient } from "npm:@supabase/supabase-js@2";

const ALLOWED_ORIGIN = "https://devshowcase.braxcode.com";

function corsHeaders(req: Request) {
  const origin = req.headers.get("Origin") || "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
  if (origin === ALLOWED_ORIGIN) headers["Access-Control-Allow-Origin"] = ALLOWED_ORIGIN;
  return headers;
}

function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  if (req.method !== "POST") {
    return json(req, { error: "Method not allowed" }, 405);
  }

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return json(req, { error: "Unauthorized" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    console.error("delete-account: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    return json(req, { error: "Server not configured" }, 500);
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await admin.auth.getUser(token);
  const user = userData?.user;
  if (userError || !user) return json(req, { error: "Unauthorized" }, 401);
  const uid = user.id;

  // 1. Remove files in the user's folders and legacy root-level files.
  for (const bucket of ["avatars", "project-images"]) {
    const paths: string[] = [];
    const folder = await admin.storage.from(bucket).list(uid, { limit: 1000 });
    for (const item of folder.data || []) {
      if (item.id) paths.push(`${uid}/${item.name}`);
    }
    const root = await admin.storage.from(bucket).list("", { limit: 1000 });
    for (const item of root.data || []) {
      if (item.id && (item.name.startsWith(`${uid}_`) || item.name.startsWith(`avatar_${uid}.`))) {
        paths.push(item.name);
      }
    }
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await admin.storage.from(bucket).remove(paths.slice(i, i + 100));
      if (error) console.error(`delete-account: storage cleanup failed (${bucket}):`, error.message);
    }
  }

  // 2. Delete database rows owned by the user.
  const dbSteps = [
    ["project_reactions", admin.from("project_reactions").delete().eq("user_id", uid)],
    ["showcase_comments", admin.from("showcase_comments").delete().eq("user_id", uid)],
    ["notifications", admin.from("notifications").delete().eq("user_id", uid)],
    ["profile_views_viewed", admin.from("profile_views").delete().eq("viewed_user_id", uid)],
    ["profile_views_viewer", admin.from("profile_views").delete().eq("viewer_id", uid)],
    ["showcase_projects", admin.from("showcase_projects").delete().eq("user_id", uid)],
    ["profiles", admin.from("profiles").delete().eq("id", uid)],
  ];
  for (const [label, step] of dbSteps) {
    const { error } = await step;
    if (error) console.error(`delete-account: ${label} cleanup failed:`, error.message);
  }

  // 3. Delete the auth user last.
  const { error: deleteError } = await admin.auth.admin.deleteUser(uid);
  if (deleteError) {
    console.error("delete-account: auth delete failed:", deleteError.message);
    return json(req, { error: "Could not delete account" }, 500);
  }

  return json(req, { ok: true });
});
