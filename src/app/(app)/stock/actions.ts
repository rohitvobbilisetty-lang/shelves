"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";

const Transfer = z.object({ from: z.uuid(), to: z.uuid(), qty: z.coerce.number().positive(), note: z.string().max(300).optional(), client_ref: z.uuid() });

export async function transferStock(_: unknown, form: FormData) {
  const p = Transfer.safeParse(Object.fromEntries(form));
  if (!p.success) return { error: "Choose where to move it and enter a quantity above zero." };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("transfer_stock", {
    p_from_stock_point: p.data.from, p_to_location: p.data.to, p_qty: p.data.qty, p_note: p.data.note || null, p_client_ref: p.data.client_ref,
  });
  if (error) return { error: error.message };
  revalidatePath("/stock", "layout");
  return { ok: true };
}
