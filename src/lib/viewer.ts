import type { SupabaseClient } from "@supabase/supabase-js";
import type { Viewer } from "./types";

/** Profile, membership and tenancy of one signed-in user. Used by the server and by the browser, each with that user's own session. */
export async function loadViewer(supabase: SupabaseClient, uid: string): Promise<Viewer | null> {
  const [p, m, t] = await Promise.all([
    supabase.from("profiles").select("id,email,name,phone,company,role").eq("id", uid).maybeSingle(),
    supabase.from("memberships").select("status,until").eq("user_id", uid).maybeSingle(),
    supabase.from("office_tenants").select("office_id").eq("user_id", uid).maybeSingle(),
  ]);
  if (!p.data) return null;
  const mem = m.data;
  const isMember = !!mem && mem.status === "active" && (!mem.until || new Date(mem.until).getTime() > Date.now());
  return {
    id: p.data.id,
    email: p.data.email,
    name: p.data.name,
    phone: p.data.phone,
    company: p.data.company,
    role: p.data.role === "admin" ? "admin" : "customer",
    isMember,
    memberUntil: isMember ? (mem?.until ?? null) : null,
    officeId: t.data?.office_id ?? null,
  };
}
