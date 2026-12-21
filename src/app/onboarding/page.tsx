import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { CURRENCIES } from "@/lib/format";
import { OnboardingForm } from "./form";

export const metadata = { title: "Set up" };

export default async function Onboarding() {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const s = await getSession();
  return (
    <main className="min-h-dvh px-5 py-12 sm:py-20">
      <div className="mx-auto max-w-xl">
        <p className="t-title text-xl">SHELVES</p>
        <h1 className="mt-6 t-shout text-6xl leading-[.9]">Set up your business</h1>
        <p className="mt-4 text-lg text-ink-2">Start with one outlet and the departments that keep their own stock. You can add outlets, locations and people afterwards.</p>
        <OnboardingForm currencies={CURRENCIES.map((c) => ({ code: c.code, label: c.label }))} hasOrg={!!s?.orgs.length} />
      </div>
    </main>
  );
}
