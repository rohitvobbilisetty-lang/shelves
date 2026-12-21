import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseServer } from "./supabase/server";

export type Role = "owner" | "manager" | "outlet_manager" | "department_manager" | "staff";

export interface Membership {
  id: string;
  org_id: string;
  role: Role;
  outlet_id: string | null;
  department_id: string | null;
  can_receive: boolean;
  can_approve: boolean;
}

export interface Org {
  id: string;
  name: string;
  currency_code: string;
  locale: string;
  timezone: string;
  incident_approval_threshold: number;
  count_variance_pct: number;
  count_variance_value: number;
  count_overdue_days: number;
}

export interface Dept { id: string; name: string; outlet_id: string; outlet_name: string }

export interface Session {
  userId: string;
  name: string;
  email: string;
  orgs: { id: string; name: string }[];
  org: Org;
  memberships: Membership[];
  /** best (highest) role in this organisation */
  role: Role;
  isOwner: boolean;
  /** owner / manager / outlet manager */
  isManagement: boolean;
  outlets: { id: string; name: string }[];
  /** departments where the user can count and report */
  operateDepts: Dept[];
  /** departments where the user can approve */
  approveDepts: Dept[];
  /** departments where the user can receive deliveries */
  receiveDepts: Dept[];
}

const RANK: Record<Role, number> = { owner: 5, manager: 4, outlet_manager: 3, department_manager: 2, staff: 1 };
export const ROLE_LABEL: Record<Role, string> = {
  owner: "Owner", manager: "Manager", outlet_manager: "Outlet manager",
  department_manager: "Department manager", staff: "Team member",
};

export const getSession = cache(async (): Promise<Session | null> => {
  const supabase = await supabaseServer();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;

  const [{ data: profile }, { data: mems }] = await Promise.all([
    supabase.from("profiles").select("full_name, email").eq("id", auth.user.id).single(),
    supabase.from("memberships").select("id, org_id, role, outlet_id, department_id, can_receive, can_approve, organisations(id, name)")
      .eq("user_id", auth.user.id).eq("is_active", true),
  ]);
  const memberships = (mems ?? []) as unknown as (Membership & { organisations: { id: string; name: string } })[];
  const orgMap = new Map(memberships.map((m) => [m.org_id, m.organisations]));
  const orgs = [...orgMap.values()];
  if (!orgs.length) {
    return { userId: auth.user.id, name: profile?.full_name ?? "", email: profile?.email ?? auth.user.email ?? "", orgs: [] } as unknown as Session;
  }

  const store = await cookies();
  const wanted = store.get("shelves_org")?.value;
  const orgId = orgMap.has(wanted ?? "") ? wanted! : orgs[0].id;
  const mine = memberships.filter((m) => m.org_id === orgId);
  const role = mine.reduce<Role>((best, m) => (RANK[m.role] > RANK[best] ? m.role : best), "staff");

  const [{ data: org }, { data: outlets }, { data: depts }] = await Promise.all([
    supabase.from("organisations").select("id, name, currency_code, locale, timezone, incident_approval_threshold, count_variance_pct, count_variance_value, count_overdue_days").eq("id", orgId).single(),
    supabase.from("outlets").select("id, name").eq("org_id", orgId).eq("is_active", true).order("name"),
    supabase.from("departments").select("id, name, outlet_id, outlets(name)").eq("org_id", orgId).eq("is_active", true).order("name"),
  ]);
  const allDepts: Dept[] = ((depts ?? []) as unknown as { id: string; name: string; outlet_id: string; outlets: { name: string } }[])
    .map((d) => ({ id: d.id, name: d.name, outlet_id: d.outlet_id, outlet_name: d.outlets.name }));

  const covers = (m: Membership, d: Dept) =>
    m.role === "owner" ||
    (m.role === "manager" && (!m.outlet_id || m.outlet_id === d.outlet_id)) ||
    (m.role === "outlet_manager" && m.outlet_id === d.outlet_id) ||
    ((m.role === "department_manager" || m.role === "staff") && m.department_id === d.id);
  const operateDepts = allDepts.filter((d) => mine.some((m) => covers(m, d)));
  const approveDepts = allDepts.filter((d) => mine.some((m) => covers(m, d) && (m.role !== "staff" || m.can_approve)));
  const receiveDepts = allDepts.filter((d) => mine.some((m) => covers(m, d) && (m.role !== "staff" || m.can_receive || m.can_approve)));
  const visibleOutletIds = new Set(operateDepts.map((d) => d.outlet_id));

  return {
    userId: auth.user.id,
    name: profile?.full_name ?? "",
    email: profile?.email ?? auth.user.email ?? "",
    orgs,
    org: { ...(org as Org), incident_approval_threshold: Number(org!.incident_approval_threshold),
           count_variance_pct: Number(org!.count_variance_pct), count_variance_value: Number(org!.count_variance_value) },
    memberships: mine,
    role,
    isOwner: role === "owner",
    isManagement: RANK[role] >= RANK.outlet_manager,
    outlets: (outlets ?? []).filter((o) => role === "owner" || visibleOutletIds.has(o.id)),
    operateDepts, approveDepts, receiveDepts,
  };
});

/** For pages: signed in and part of an organisation, or redirect. */
export async function requireSession(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/login");
  if (!s.orgs.length) redirect("/onboarding");
  return s;
}
