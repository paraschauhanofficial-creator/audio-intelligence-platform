import { createClient } from "@supabase/supabase-js";
import { EGRESS_BUDGET, STORAGE_BUDGET, planKeyForExport as planKeyFor } from "@/lib/usageTracking";
import { logAdminProbe } from "@/lib/security-log";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

async function verifyAdmin(req: Request) {
  const authHeader = req.headers.get("authorization");
  if (!authHeader) return null;
  const token = authHeader.replace("Bearer ", "");

  const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !user) return null;

  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  return profile?.role === "admin" ? user : null;
}



export async function GET(req: Request) {
  const caller = await verifyAdmin(req);
  if (!caller) { void logAdminProbe(req, "/api/admin/usage"); return Response.json({ error: "Unauthorized" }, { status: 403 }); }

  const { data: profiles } = await supabaseAdmin
    .from("profiles")
    .select("id, email, full_name, role, plan");

  if (!profiles) return Response.json({ users: [] });

  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);

  // three queries for everyone (was three per user): sizes only, summed here
  const sum = (rows: { user_id: string; v: number | null }[]) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.user_id, (m.get(r.user_id) ?? 0) + (r.v ?? 0));
    return m;
  };
  const all = async (table: string, col: string, since?: string) => {
    const out: { user_id: string; v: number | null }[] = [];
    for (let from = 0; ; from += 1000) {   // page through (PostgREST returns 1000 rows at a time)
      let q = supabaseAdmin.from(table).select(`user_id, ${col}`).range(from, from + 999);
      if (since) q = q.gte("created_at", since);
      const { data, error } = await q;
      if (error || !data?.length) break;
      for (const r of data as unknown as Record<string, unknown>[]) out.push({ user_id: String(r.user_id), v: Number(r[col]) || 0 });
      if (data.length < 1000) break;
    }
    return out;
  };
  const [mix, stems, events] = await Promise.all([
    all("project_files", "file_size"),
    all("project_stems", "file_size"),
    all("usage_events", "bytes_actual", startOfMonth.toISOString()),
  ]);
  const mixBy = sum(mix), stemBy = sum(stems), egressBy = sum(events);

  const results = profiles.map((p) => {
    const planKey = planKeyFor(p.role, p.plan);
    return {
      id: p.id,
      email: p.email,
      full_name: p.full_name,
      role: p.role,
      plan: p.plan,
      storageUsedBytes: (mixBy.get(p.id) ?? 0) + (stemBy.get(p.id) ?? 0),
      storageBudgetBytes: STORAGE_BUDGET[planKey],
      egressUsedBytes: egressBy.get(p.id) ?? 0,
      egressBudgetBytes: EGRESS_BUDGET[planKey],
    };
  });

  return Response.json({ users: results });
}