import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { displayLogin } from "@/lib/login-id";
import { signOut } from "@/app/login/actions";
import { PasswordForm } from "./form";

export const metadata = { title: "Choose a password" };

export default async function ChangePassword() {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const first = Boolean(user.user_metadata?.must_change_password);
  return (
    <main className="min-h-dvh px-5 py-12 sm:py-20">
      <div className="mx-auto max-w-sm">
        <p className="t-title text-xl">SHELVES</p>
        <h1 className="mt-6 t-shout text-5xl leading-[.9]">{first ? "Choose your own password" : "Change your password"}</h1>
        <p className="mt-4 text-lg text-ink-2">
          {first ? "The password you were given only works once. Pick one only you know; you'll use it from now on." : "Pick a new password for your login."}
        </p>
        <p className="mt-3 text-ink-2">Login ID: <span className="font-semibold text-ink">{displayLogin(user.email)}</span></p>
        <PasswordForm />
        <form action={signOut} className="mt-6"><button className="text-ink-2 underline underline-offset-4">Sign out</button></form>
      </div>
    </main>
  );
}
