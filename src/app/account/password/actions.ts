"use server";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

export async function changePassword(_: unknown, form: FormData) {
  const password = String(form.get("password") ?? "");
  const again = String(form.get("again") ?? "");
  if (password.length < 10) return { error: "Use at least 10 characters." };
  if (password !== again) return { error: "The two passwords are different. Type the same one twice." };
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { error } = await supabase.auth.updateUser({ password, data: { must_change_password: false } });
  if (error) return { error: /same|different from the old/i.test(error.message) ? "Choose a password different from the one you were given." : error.message };
  redirect("/");
}
