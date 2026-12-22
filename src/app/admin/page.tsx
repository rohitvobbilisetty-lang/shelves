import { notFound } from "next/navigation";
import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/session";
import { Chip } from "@/components/ui";
import { CURRENCIES, TIMEZONES, ago, dateOnly } from "@/lib/format";
import { displayLogin } from "@/lib/login-id";
import { CafeForm } from "./cafe-form";

export const metadata = { title: "Cafés" };

type Cafe = { id: string; name: string; currency_code: string; licence_status: string; licensed_until: string | null; licensed: boolean;
  outlets: number; people: number; last_activity: string | null; owners: { name: string; email: string }[] };

export default async function AdminHome() {
  // pages render alongside the layout, so each checks for itself
  if (!(await isPlatformAdmin())) notFound();
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc("admin_organisations");
  if (error) throw new Error(error.message);
  const cafes = (data ?? []) as Cafe[];
  const live = cafes.filter((c) => c.licensed).length;
  return (
    <div className="space-y-12">
      <section>
        <h1 className="t-shout text-5xl">Cafés</h1>
        <p className="mt-2 text-ink-2">{cafes.length} {cafes.length === 1 ? "business" : "businesses"}, {live} licensed now.</p>
        <div className="mt-6 overflow-x-auto -mx-5 px-5">
          <table className="w-full min-w-[760px] text-left">
            <thead className="t-label text-ink-3"><tr className="border-b border-line">
              <th className="py-2 font-semibold">Business</th><th className="py-2 font-semibold">Owner login</th>
              <th className="py-2 font-semibold">Licence</th><th className="py-2 font-semibold text-right">Outlets</th>
              <th className="py-2 font-semibold text-right">People</th><th className="py-2 font-semibold pl-6">Last used</th>
            </tr></thead>
            <tbody className="divide-y divide-line">
              {cafes.map((c) => (
                <tr key={c.id}>
                  <td className="py-3"><Link href={`/admin/${c.id}`} className="font-semibold hover:underline">{c.name}</Link></td>
                  <td className="py-3 text-ink-2">{c.owners.map((o) => displayLogin(o.email)).join(", ") || "—"}</td>
                  <td className="py-3">
                    {c.licence_status === "suspended" ? <Chip tone="short">Suspended</Chip>
                      : !c.licensed ? <Chip tone="hold">Ended {dateOnly(c.licensed_until!, "UTC")}</Chip>
                      : <Chip tone="ok">{c.licensed_until ? `Until ${dateOnly(c.licensed_until, "UTC")}` : "Active"}</Chip>}
                  </td>
                  <td className="py-3 text-right t-num">{c.outlets}</td>
                  <td className="py-3 text-right t-num">{c.people}</td>
                  <td className="py-3 pl-6 text-ink-2">{c.last_activity ? ago(c.last_activity) : "Never"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="rounded-tile border border-line-2 bg-plate p-6">
        <h2 className="t-title text-3xl">New café</h2>
        <p className="mt-1 mb-6 text-ink-2 max-w-prose">Creates the business with its first outlet and departments, and a login for the owner. The owner then adds their items and their own staff logins.</p>
        <CafeForm currencies={CURRENCIES.map((c) => ({ code: c.code, label: c.label }))} timezones={TIMEZONES} />
      </section>
    </div>
  );
}
