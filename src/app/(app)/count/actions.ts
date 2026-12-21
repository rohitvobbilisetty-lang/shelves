"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export async function startCount(form: FormData) {
  const dept = String(form.get("department") ?? "");
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc("start_count", { p_department: dept });
  if (error) throw new Error(error.message);
  redirect(`/count/${data}`);
}

export async function submitCount(sessionId: string, note: string | null) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc("submit_count", { p_session: sessionId, p_note: note });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: true as const, result: data as { items_counted: number; items_total: number; items_flagged: number; variance_value: number } };
}

export async function discardCount(sessionId: string, reason: string) {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("cancel_count", { p_session: sessionId, p_reason: reason || null });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  redirect("/");
}
