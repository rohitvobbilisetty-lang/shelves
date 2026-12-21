"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";
import { CURRENCIES } from "@/lib/format";

const Setup = z.object({
  name: z.string().trim().min(2).max(120),
  currency: z.string().refine((c) => CURRENCIES.some((x) => x.code === c)),
  outlet: z.string().trim().min(2).max(80),
  departments: z.array(z.string().trim().min(1).max(60)).min(1).max(12),
});

export async function createOrganisation(_: unknown, form: FormData) {
  const p = Setup.safeParse({
    name: form.get("name"), currency: form.get("currency"), outlet: form.get("outlet"),
    departments: [...new Set(form.getAll("departments").map(String).concat(String(form.get("other") ?? "").split(",")).map((x) => x.trim()).filter(Boolean))],
  });
  if (!p.success) return { error: "Give the business and outlet a name, and choose at least one department." };
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc("create_organisation", { p_name: p.data.name, p_currency: p.data.currency, p_outlet: p.data.outlet, p_departments: p.data.departments });
  if (error) return { error: error.message };
  (await cookies()).set("shelves_org", data as string, { path: "/", httpOnly: true, sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  redirect("/settings?tab=catalogue&welcome=1");
}
