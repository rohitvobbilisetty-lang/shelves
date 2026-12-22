"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { CURRENCIES } from "@/lib/format";
import { createLogin, deleteLogin, resetPassword } from "@/lib/accounts";
import { displayLogin, toAuthEmail } from "@/lib/login-id";

export type FormState = { error?: string; ok?: string; handover?: { name: string; login: string; password: string } } | null;
const done = (ok: string): FormState => { revalidatePath("/", "layout"); return { ok }; };
const text = (max: number) => z.string().trim().min(1).max(max);
const optNum = z.union([z.literal("").transform(() => null), z.coerce.number().nonnegative()]).nullable();

async function admin() {
  const s = await requireSession();
  if (!s.isManagement) throw new Error("Only owners and managers can change settings.");
  return { s, supabase: await supabaseServer() };
}

export async function saveBusiness(_: FormState, f: FormData): Promise<FormState> {
  const { s, supabase } = await admin();
  const p = z.object({
    name: text(120), currency: z.string().refine((c) => CURRENCIES.some((x) => x.code === c)),
    threshold: z.coerce.number().nonnegative(), variance_pct: z.coerce.number().min(0).max(100),
    variance_value: z.coerce.number().nonnegative(), overdue_days: z.coerce.number().int().min(1).max(90),
  }).safeParse(Object.fromEntries(f));
  if (!p.success) return { error: "Check the values: amounts can't be negative and a percentage is 0 to 100." };
  const locale = CURRENCIES.find((c) => c.code === p.data.currency)!.locale;
  const { error } = await supabase.from("organisations").update({
    name: p.data.name, currency_code: p.data.currency, locale, incident_approval_threshold: p.data.threshold,
    count_variance_pct: p.data.variance_pct, count_variance_value: p.data.variance_value, count_overdue_days: p.data.overdue_days,
  }).eq("id", s.org.id);
  return error ? { error: error.message } : done("Saved.");
}

export async function addOutlet(_: FormState, f: FormData): Promise<FormState> {
  const { s, supabase } = await admin();
  const name = text(80).safeParse(f.get("name"));
  if (!name.success) return { error: "Name the outlet." };
  const { error } = await supabase.from("outlets").insert({ org_id: s.org.id, name: name.data });
  return error ? { error: error.code === "23505" ? "There is already an outlet with that name." : error.message } : done("Outlet added.");
}

export async function addDepartment(_: FormState, f: FormData): Promise<FormState> {
  const { s, supabase } = await admin();
  const p = z.object({ outlet: z.uuid(), name: text(60), location: z.string().trim().max(80).optional() }).safeParse(Object.fromEntries(f));
  if (!p.success) return { error: "Name the department." };
  const { data: d, error } = await supabase.from("departments").insert({ org_id: s.org.id, outlet_id: p.data.outlet, name: p.data.name }).select("id").single();
  if (error) return { error: error.code === "23505" ? "That outlet already has a department with that name." : error.message };
  const loc = p.data.location || `${p.data.name} store`;
  await supabase.from("locations").insert({ org_id: s.org.id, outlet_id: p.data.outlet, department_id: d.id, name: loc, kind: "storage_room" });
  return done("Department added.");
}

export async function addLocation(_: FormState, f: FormData): Promise<FormState> {
  const { s, supabase } = await admin();
  const p = z.object({ department: z.uuid(), name: text(80), kind: z.enum(["storage_room", "shelf", "refrigerator", "freezer", "bar", "counter", "kitchen", "central_store", "cabinet", "other"]) }).safeParse(Object.fromEntries(f));
  if (!p.success) return { error: "Name the location." };
  const { data: d } = await supabase.from("departments").select("outlet_id").eq("id", p.data.department).single();
  if (!d) return { error: "Department not found." };
  const { error } = await supabase.from("locations").insert({ org_id: s.org.id, outlet_id: d.outlet_id, department_id: p.data.department, name: p.data.name, kind: p.data.kind });
  return error ? { error: error.code === "23505" ? "That department already has a location with that name." : error.message } : done("Location added.");
}

export async function addPerson(_: FormState, f: FormData): Promise<FormState> {
  const { s, supabase } = await admin();
  const p = z.object({
    name: z.string().trim().min(2).max(80), login: z.string().trim().min(3).max(120),
    role: z.enum(["owner", "manager", "outlet_manager", "department_manager", "staff"]),
    scope: z.string(), receive: z.string().optional(), approve: z.string().optional(),
  }).safeParse(Object.fromEntries(f));
  if (!p.success) return { error: "Enter their name and a login ID, and choose a role." };
  const [kind, id] = p.data.scope.split(":");
  const outlet = kind === "outlet" ? id : null, department = kind === "dept" ? id : null;
  if ((p.data.role === "staff" || p.data.role === "department_manager") && !department) return { error: "A team member or department manager looks after one department. Choose it under Looks after." };
  if (p.data.role === "outlet_manager" && !outlet) return { error: "An outlet manager looks after one outlet. Choose All of … under Looks after." };
  if (p.data.role === "owner" && kind !== "org") return { error: "An owner looks after everything." };
  // permission first, so nobody can create logins they could not then use
  const { data: allowed } = await supabase.rpc("can_add_person", { p_org: s.org.id, p_role: p.data.role, p_outlet: outlet, p_department: department });
  if (!allowed) return { error: "You can only add people inside what you look after." };
  const login = await createLogin(p.data.login, p.data.name);
  if ("error" in login) return { error: login.error };
  const { error } = await supabase.rpc("add_member", {
    p_org: s.org.id, p_email: toAuthEmail(p.data.login), p_role: p.data.role, p_outlet: outlet, p_department: department,
    p_can_receive: p.data.receive === "on", p_can_approve: p.data.approve === "on",
  });
  if (error) { await deleteLogin(login.userId); return { error: error.message }; }
  revalidatePath("/settings");
  return { ok: `${p.data.name} added.`, handover: { name: p.data.name, login: displayLogin(toAuthEmail(p.data.login)), password: login.password } };
}

export async function resetPersonPassword(_: FormState, f: FormData): Promise<FormState> {
  const { s, supabase } = await admin();
  const user = z.uuid().safeParse(f.get("user"));
  if (!user.success) return { error: "Choose a person." };
  const { data: allowed } = await supabase.rpc("can_manage_person", { p_org: s.org.id, p_user: user.data });
  if (!allowed) return { error: "You can't reset this person's password. Ask the owner." };
  const { data: prof } = await supabase.from("profiles").select("full_name, email").eq("id", user.data).single();
  const r = await resetPassword(user.data);
  if ("error" in r) return { error: r.error };
  return { ok: "New password made.", handover: { name: prof?.full_name ?? "them", login: displayLogin(prof?.email), password: r.password } };
}

export async function removePerson(_: FormState, f: FormData): Promise<FormState> {
  const { s, supabase } = await admin();
  const user = z.uuid().safeParse(f.get("user"));
  if (!user.success) return { error: "Choose a person." };
  const { error } = await supabase.rpc("remove_person", { p_org: s.org.id, p_user: user.data });
  if (error) return { error: /can't remove/i.test(error.message) ? "You can't remove this person. Ask the owner." : error.message };
  return done("Access removed.");
}

const UNIT = z.string().trim().min(1).max(16);
export async function addItem(_: FormState, f: FormData): Promise<FormState> {
  const { s, supabase } = await admin();
  const p = z.object({
    name: text(160), sku: z.string().trim().min(1).max(40), category: z.uuid(), stock_unit: UNIT, purchase_unit: z.string().trim().min(1).max(40),
    purchase_factor: z.coerce.number().positive(), price: optNum, supplier: z.union([z.literal(""), z.uuid()]),
    location: z.uuid(), min: optNum, par: optNum, approval: z.string().optional(), expiry: z.string().optional(),
  }).safeParse(Object.fromEntries(f));
  if (!p.success) return { error: "Fill in the name, code, units and where it is kept. Pack size must be above zero." };
  const v = p.data;
  // no near-duplicates: the same name with different spacing, case or punctuation is the same item
  const normalised = v.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const { data: existing } = await supabase.from("items").select("id, name, sku").eq("org_id", s.org.id);
  const clash = (existing ?? []).find((i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() === normalised || i.sku.toLowerCase() === v.sku.toLowerCase());
  if (clash) return { error: `${clash.name} (${clash.sku}) already exists. Add a stock location to it instead of creating a second item.` };
  const { data: item, error } = await supabase.from("items").insert({
    org_id: s.org.id, name: v.name, sku: v.sku.toUpperCase(), category_id: v.category, stock_unit: v.stock_unit, purchase_unit: v.purchase_unit,
    purchase_factor: v.purchase_factor, purchase_price: v.price, default_supplier_id: v.supplier || null,
    requires_approval: v.approval === "on", track_expiry: v.expiry === "on", created_by: s.userId,
  }).select("id").single();
  if (error) return { error: error.message };
  const { error: e2 } = await supabase.from("stock_points").insert({ org_id: s.org.id, item_id: item.id, location_id: v.location, min_qty: v.min, par_qty: v.par });
  if (e2) return { error: `Item created, but it could not be placed: ${e2.message}` };
  return done(`${v.name} added.`);
}

export async function addSupplier(_: FormState, f: FormData): Promise<FormState> {
  const { s, supabase } = await admin();
  const p = z.object({ name: text(160), tax_id: z.string().trim().max(30).optional(), phone: z.string().trim().max(30).optional(), email: z.union([z.literal(""), z.email()]).optional() }).safeParse(Object.fromEntries(f));
  if (!p.success) return { error: "Name the supplier; check the email address." };
  const { error } = await supabase.from("suppliers").insert({ org_id: s.org.id, name: p.data.name, tax_id: p.data.tax_id || null, phone: p.data.phone || null, email: p.data.email || null });
  return error ? { error: error.code === "23505" ? "A supplier with that name already exists." : error.message } : done("Supplier added.");
}

export async function saveRule(_: FormState, f: FormData): Promise<FormState> {
  const { s, supabase } = await admin();
  const roles = ["owner", "manager", "outlet_manager", "department_manager", "staff"].filter((r) => f.get(`role_${r}`) === "on");
  const p = z.object({ id: z.union([z.literal(""), z.uuid()]), event_type: z.string().max(60), min_severity: z.enum(["info", "notice", "warning", "critical"]), enabled: z.string().optional() })
    .safeParse(Object.fromEntries(f));
  if (!p.success || !roles.length) return { error: "Choose who should be alerted." };
  const row = { event_type: p.data.event_type || null, min_severity: p.data.min_severity, notify_roles: roles, is_enabled: p.data.enabled === "on" };
  const { error } = p.data.id
    ? await supabase.from("notification_rules").update(row).eq("id", p.data.id).eq("org_id", s.org.id)
    : await supabase.from("notification_rules").insert({ ...row, org_id: s.org.id });
  return error ? { error: error.message } : done("Alert rule saved.");
}
