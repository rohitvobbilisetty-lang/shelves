"use server";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { toAuthEmail } from "@/lib/login-id";

export async function signIn(_: unknown, form: FormData) {
  const login = String(form.get("login") ?? "");
  const password = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "/");
  const email = toAuthEmail(login);
  if (!login.trim() || !password) return { error: "Enter your login ID and password." };
  const supabase = await supabaseServer();
  const { data, error } = email ? await supabase.auth.signInWithPassword({ email, password }) : { data: null, error: true };
  if (error || !data?.user) return { error: "That login ID and password don't match. Check with whoever gave you your login." };
  if (data.user.user_metadata?.must_change_password) redirect("/account/password");
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function signOut() {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  redirect("/login");
}
