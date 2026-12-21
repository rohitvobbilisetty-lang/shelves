"use server";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export async function decideIncident(_: unknown, form: FormData) {
  const id = String(form.get("id"));
  const approve = form.get("decision") === "approve";
  const note = String(form.get("note") ?? "").trim();
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("decide_incident", { p_incident: id, p_approve: approve, p_note: note || null });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: true, approved: approve };
}
