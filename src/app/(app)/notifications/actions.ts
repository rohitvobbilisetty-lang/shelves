"use server";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export async function markRead(ids: string[] | null) {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("mark_notifications_read", { p_ids: ids });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}
