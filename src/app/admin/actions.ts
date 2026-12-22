"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isPlatformAdmin } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { CURRENCIES, TIMEZONES } from "@/lib/format";
import { createLogin, deleteLogin, resetPassword } from "@/lib/accounts";
import { displayLogin, toAuthEmail } from "@/lib/login-id";

export type Handover = { name: string; login: string; password: string };
export type AdminState = { error?: string; ok?: string; handover?: Handover; orgId?: string } | null;

async function guard() {
  // the database checks again inside every function; this just gives a clear message early
  if (!(await isPlatformAdmin())) throw new Error("Only SHELVES admins can do this.");
  return supabaseServer();
}

const NewCafe = z.object({
  name: z.string().trim().min(2).max(120),
  outlet: z.string().trim().min(2).max(80),
  currency: z.string().refine((c) => CURRENCIES.some((x) => x.code === c)),
  timezone: z.string().refine((t) => TIMEZONES.some(([z]) => z === t)),
  departments: z.array(z.string().trim().min(1).max(60)).min(1).max(12),
  owner_name: z.string().trim().min(2).max(80),
  owner_login: z.string().trim().min(3).max(120),
  until: z.union([z.literal(""), z.iso.date()]),
});

export async function createCafe(_: AdminState, f: FormData): Promise<AdminState> {
  const supabase = await guard();
  const p = NewCafe.safeParse({
    ...Object.fromEntries(f),
    departments: [...new Set(f.getAll("departments").map(String).concat(String(f.get("other") ?? "").split(",")).map((x) => x.trim()).filter(Boolean))],
  });
  if (!p.success) return { error: "Fill in the business, first outlet, at least one department, and the owner's name and login ID." };
  const v = p.data;
  const login = await createLogin(v.owner_login, v.owner_name);
  if ("error" in login) return { error: login.error };
  const { data: orgId, error } = await supabase.rpc("create_organisation", {
    p_name: v.name, p_currency: v.currency, p_outlet: v.outlet, p_departments: v.departments,
    p_owner: login.userId, p_licensed_until: v.until || null,
    p_locale: CURRENCIES.find((c) => c.code === v.currency)!.locale, p_timezone: v.timezone,
  });
  if (error) {
    await deleteLogin(login.userId);
    return { error: error.message };
  }
  revalidatePath("/admin");
  return {
    ok: `${v.name} is set up.`, orgId: orgId as string,
    handover: { name: v.owner_name, login: displayLogin(toAuthEmail(v.owner_login)), password: login.password },
  };
}

const Licence = z.object({
  org: z.uuid(), status: z.enum(["active", "suspended"]),
  until: z.union([z.literal(""), z.iso.date()]), note: z.string().max(500).optional(),
});

export async function saveLicence(_: AdminState, f: FormData): Promise<AdminState> {
  const supabase = await guard();
  const p = Licence.safeParse(Object.fromEntries(f));
  if (!p.success) return { error: "Choose active or suspended, and a valid date if there is one." };
  const { error } = await supabase.rpc("set_licence", { p_org: p.data.org, p_status: p.data.status, p_until: p.data.until || null, p_note: p.data.note ?? null });
  if (error) return { error: error.message };
  revalidatePath("/admin", "layout");
  return { ok: p.data.status === "suspended" ? "Suspended. Nobody in this café can open it now." : "Saved." };
}

export async function resetLogin(_: AdminState, f: FormData): Promise<AdminState> {
  const supabase = await guard();
  const p = z.object({ org: z.uuid(), user: z.uuid() }).safeParse(Object.fromEntries(f));
  if (!p.success) return { error: "Choose a person." };
  // only people who belong to this café
  const { data: people, error: e1 } = await supabase.rpc("admin_members", { p_org: p.data.org });
  if (e1) return { error: e1.message };
  const person = (people as { user_id: string; name: string; email: string }[]).find((x) => x.user_id === p.data.user);
  if (!person) return { error: "That person isn't in this café." };
  const r = await resetPassword(person.user_id);
  if ("error" in r) return { error: r.error };
  return { ok: "New password made.", handover: { name: person.name, login: displayLogin(person.email), password: r.password } };
}
