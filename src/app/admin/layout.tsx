import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/session";
import { signOut } from "@/app/login/actions";

export const metadata = { title: { default: "Admin", template: "%s | SHELVES admin" } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin");
  if (user.user_metadata?.must_change_password) redirect("/account/password");
  if (!(await isPlatformAdmin())) notFound();
  return (
    <div className="min-h-dvh">
      <header className="bg-ink text-steel">
        <div className="mx-auto max-w-6xl px-5 py-4 flex items-center gap-6">
          <Link href="/admin" className="t-title text-xl">SHELVES admin</Link>
          <span className="text-steel/70 hidden sm:inline">Licences and logins</span>
          <form action={signOut} className="ml-auto"><button className="underline underline-offset-4">Sign out</button></form>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-10">{children}</main>
    </div>
  );
}
