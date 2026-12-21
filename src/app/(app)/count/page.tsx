import Link from "next/link";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { startCount } from "./actions";
import { ago } from "@/lib/format";
import { Chip, PageHead } from "@/components/ui";

export const metadata = { title: "Count" };

export default async function CountPicker() {
  const s = await requireSession();
  const supabase = await supabaseServer();
  const ids = s.operateDepts.map((d) => d.id);
  const [{ data: open }, { data: last }, { data: points }] = await Promise.all([
    supabase.from("count_sessions").select("id, department_id, last_activity_at, profiles!count_started_profile(full_name)").eq("status", "in_progress").in("department_id", ids),
    supabase.from("count_sessions").select("department_id, submitted_at").eq("status", "submitted").in("department_id", ids).order("submitted_at", { ascending: false }),
    supabase.from("stock_points").select("department_id").eq("is_active", true).in("department_id", ids),
  ]);
  const openBy = new Map((open ?? []).map((o) => [o.department_id, o as unknown as { id: string; last_activity_at: string; profiles: { full_name: string } }]));
  const lastBy = new Map<string, string>();
  for (const l of last ?? []) if (!lastBy.has(l.department_id)) lastBy.set(l.department_id, l.submitted_at);
  const n = new Map<string, number>();
  for (const p of points ?? []) n.set(p.department_id, (n.get(p.department_id) ?? 0) + 1);
  const outlets = [...new Set(s.operateDepts.map((d) => d.outlet_name))];

  return (
    <div>
      <PageHead title="Count" sub="Pick the department you are counting. Anyone else counting it joins the same sheet." />
      {outlets.map((o) => (
        <section key={o} className="mb-8">
          {outlets.length > 1 && <h2 className="t-title text-xl mb-2">{o}</h2>}
          <ul className="grid gap-3 sm:grid-cols-2">
            {s.operateDepts.filter((d) => d.outlet_name === o).map((d) => {
              const op = openBy.get(d.id);
              return (
                <li key={d.id}>
                  {op ? (
                    <Link href={`/count/${op.id}`} className="flex items-center gap-4 rounded-tile bg-plate border-2 border-orange p-5">
                      <div className="flex-1">
                        <p className="t-title text-2xl">{d.name}</p>
                        <p className="text-ink-2">Started by {op.profiles?.full_name}, last entry {ago(op.last_activity_at)}</p>
                      </div>
                      <Chip tone="live">Join count</Chip>
                    </Link>
                  ) : (
                    <form action={startCount}>
                      <input type="hidden" name="department" value={d.id} />
                      <button className="w-full text-left flex items-center gap-4 rounded-tile bg-plate border border-line-2 p-5 hover:bg-white">
                        <div className="flex-1">
                          <p className="t-title text-2xl">{d.name}</p>
                          <p className="text-ink-2">{n.get(d.id) ?? 0} items. {lastBy.get(d.id) ? `Last counted ${ago(lastBy.get(d.id))}` : "Never counted"}.</p>
                        </div>
                        <span className="font-semibold underline underline-offset-4">Start</span>
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
