import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/session";
import { Chip } from "@/components/ui";
import { HandoverForm } from "@/components/handover";
import { ROLE_LABEL, type Role } from "@/lib/session";
import { ago, dateOnly } from "@/lib/format";
import { displayLogin } from "@/lib/login-id";
import { resetLogin, saveLicence } from "../actions";

type Cafe = { id: string; name: string; currency_code: string; created_at: string; licence_status: string; licensed_until: string | null;
  licence_note: string | null; licensed: boolean; outlets: number; people: number; last_activity: string | null };
type Person = { user_id: string; name: string; email: string; role: Role; covers: string };

const field = "mt-1 h-11 w-full rounded-[10px] border border-line-2 bg-white px-3 outline-none focus:border-ink font-normal";

export default async function CafePage({ params }: { params: Promise<{ id: string }> }) {
  // pages render alongside the layout, so each checks for itself
  if (!(await isPlatformAdmin())) notFound();
  const { id } = await params;
  const supabase = await supabaseServer();
  const [{ data: cafes }, { data: people }] = await Promise.all([
    supabase.rpc("admin_organisations"),
    supabase.rpc("admin_members", { p_org: id }),
  ]);
  const c = ((cafes ?? []) as Cafe[]).find((x) => x.id === id);
  if (!c) notFound();
  // one row per person, even if they hold more than one role
  const byUser = new Map<string, Person & { roles: string[] }>();
  for (const p of (people ?? []) as Person[]) {
    const cur = byUser.get(p.user_id) ?? { ...p, roles: [] };
    cur.roles.push(`${ROLE_LABEL[p.role]}, ${p.covers}`);
    byUser.set(p.user_id, cur);
  }

  return (
    <div className="space-y-12">
      <div>
        <Link href="/admin" className="underline underline-offset-4 text-ink-2">All cafés</Link>
        <h1 className="mt-3 t-shout text-5xl">{c.name}</h1>
        <p className="mt-2 text-ink-2">
          Since {dateOnly(c.created_at)}. {c.outlets} {c.outlets === 1 ? "outlet" : "outlets"}, {c.people} {c.people === 1 ? "person" : "people"}, last used {ago(c.last_activity)}.
        </p>
        <div className="mt-3">
          {c.licence_status === "suspended" ? <Chip tone="short">Suspended: nobody can open it</Chip>
            : !c.licensed ? <Chip tone="hold">Licence ended {dateOnly(c.licensed_until, "UTC")}: locked</Chip>
            : <Chip tone="ok">{c.licensed_until ? `Licensed until ${dateOnly(c.licensed_until, "UTC")}` : "Licensed, no end date"}</Chip>}
        </div>
      </div>

      <section className="rounded-tile border border-line-2 bg-plate p-6">
        <h2 className="t-title text-2xl">Licence</h2>
        <p className="mt-1 text-ink-2 max-w-prose">Suspending, or letting the date pass, locks everyone out at once. Their data stays and comes back when you reactivate.</p>
        <HandoverForm action={saveLicence} submit="Save licence" className="mt-4 grid gap-4 sm:grid-cols-3">
          <input type="hidden" name="org" value={c.id} />
          <label className="block font-semibold">Status
            <select name="status" defaultValue={c.licence_status} className={field}>
              <option value="active">Active</option><option value="suspended">Suspended</option>
            </select>
          </label>
          <label className="block font-semibold">Licensed until<input name="until" type="date" defaultValue={c.licensed_until ?? ""} className={field} /></label>
          <label className="block font-semibold">Note for yourself<input name="note" defaultValue={c.licence_note ?? ""} maxLength={500} className={field} placeholder="e.g. Paid yearly, invoice 2026-14" /></label>
        </HandoverForm>
      </section>

      <section>
        <h2 className="t-title text-2xl">People</h2>
        <p className="mt-1 text-ink-2 max-w-prose">The owner adds and resets their own staff. Reset a password here when the owner is locked out.</p>
        <ul className="mt-4 divide-y divide-line border-y border-line">
          {[...byUser.values()].map((p) => (
            <li key={p.user_id} className="py-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-start">
              <div>
                <p className="font-semibold">{p.name}</p>
                <p className="text-ink-2">Login ID {displayLogin(p.email)}. {p.roles.join("; ")}.</p>
              </div>
              <HandoverForm action={resetLogin} submit="Reset password" tone="outline" confirm={`Make a new password for ${p.name}? Their current one stops working.`}>
                <input type="hidden" name="org" value={c.id} />
                <input type="hidden" name="user" value={p.user_id} />
              </HandoverForm>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
