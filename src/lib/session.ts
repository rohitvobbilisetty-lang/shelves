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
  licence_status: "active" | "suspended";
  licensed_until: string | null;
}

/** Same rule as app.org_licensed in the database, which is what actually enforces it. */
export function isLicensed(o: { licence_status: string; licensed_until: string | null; timezone: string }) {
  if (o.licence_status !== "active") return false;
  if (!o.licensed_until) return true;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: o.timezone }).format(new Date()); // YYYY-MM-DD
  return o.licensed_until >= today;
}

export interface Dept { id: string; name: string; outlet_id: string; outlet_name: string }

export interface Session {
  userId: string;
  name: string;
  email: string;
  orgs: { id: string; name: string; licensed: boolean }[];
  org: Org;
  /** false: the café's licence is suspended or has run out; the database shows its members nothing */
  licensed: boolean;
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
  // a password someone else handed over must be replaced first (the proxy catches page loads;
  // this catches pages rendered straight after a server action, which skip the proxy)
  if (auth.user.user_metadata?.must_change_password) redirect("/account/password");

  const [{ data: profile }, { data: mems }] = await Promise.all([
    supabase.from("profiles").select("full_name, email").eq("id", auth.user.id).single(),
    supabase.from("memberships").select("id, org_id, role, outlet_id, department_id, can_receive, can_approve, organisations(id, name, licence_status, licensed_until, timezone)")
      .eq("user_id", auth.user.id).eq("is_active", true),
  ]);
  type OrgRow = { id: string; name: string; licence_status: string; licensed_until: string | null; timezone: string };
  const memberships = (mems ?? []) as unknown as (Membership & { organisations: OrgRow })[];
  const orgMap = new Map(memberships.map((m) => [m.org_id, { id: m.organisations.id, name: m.organisations.name, licensed: isLicensed(m.organisations) }]));
  // licensed cafés first, so someone in a lapsed and a live café lands in the live one
  const orgs = [...orgMap.values()].sort((a, b) => Number(b.licensed) - Number(a.licensed));
  if (!orgs.length) {
    return { userId: auth.user.id, name: profile?.full_name ?? "", email: profile?.email ?? auth.user.email ?? "", orgs: [] } as unknown as Session;
  }

  const store = await cookies();
  const wanted = store.get("shelves_org")?.value;
  const orgId = orgMap.get(wanted ?? "")?.licensed ? wanted! : orgs[0].id;
  const mine = memberships.filter((m) => m.org_id === orgId);
  const role = mine.reduce<Role>((best, m) => (RANK[m.role] > RANK[best] ? m.role : best), "staff");

  const [{ data: org }, { data: outlets }, { data: depts }] = await Promise.all([
    supabase.from("organisations").select("id, name, currency_code, locale, timezone, incident_approval_threshold, count_variance_pct, count_variance_value, count_overdue_days, licence_status, licensed_until").eq("id", orgId).single(),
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
    licensed: orgMap.get(orgId)!.licensed,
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

export const isPlatformAdmin = cache(async (): Promise<boolean> => {
  const supabase = await supabaseServer();
  const { data } = await supabase.rpc("is_platform_admin");
  return data === true;
});

/** For pages: signed in, part of a licensed café, or redirect to where they can go. */
export async function requireSession(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/login");
  if (!s.orgs.length) redirect((await isPlatformAdmin()) ? "/admin" : "/no-access");
  if (!s.licensed) redirect("/no-access");
  return s;
}
