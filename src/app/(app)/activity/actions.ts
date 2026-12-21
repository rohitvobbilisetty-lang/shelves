"use server";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export async function reverseMovement(id: string, reason: string) {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("reverse_movement", { p_movement_id: id, p_reason: reason });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}
