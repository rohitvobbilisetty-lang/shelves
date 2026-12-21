import Link from "next/link";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { ActivityList, type ActivityRow } from "@/components/activity-list";
import { EventDetail } from "@/components/event-detail";
import { PageHead } from "@/components/ui";
import { Filters } from "./filters";

export const metadata = { title: "Activity" };

type SP = { q?: string; outlet?: string; dept?: string; actor?: string; cat?: string; sev?: string; status?: string; item?: string; from?: string; to?: string; event?: string; page?: string };
const PAGE = 40;

export default async function ActivityPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requireSession();
  const sp = await searchParams;
  const supabase = await supabaseServer();
  const page = Math.max(0, Number(sp.page ?? 0));

  let q = supabase.from("activity_feed")
    .select("id, event_type, category, title, description, severity, status, current_status, occurred_at, actor_id, actor_name, department_name, outlet_name, metadata", { count: "exact" })
    .eq("org_id", s.org.id).order("occurred_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
  if (sp.outlet) q = q.eq("outlet_id", sp.outlet);
  if (sp.dept) q = q.eq("department_id", sp.dept);
  if (sp.actor) q = q.eq("actor_id", sp.actor);
  if (sp.cat) q = q.eq("category", sp.cat);
  if (sp.sev === "attention") q = q.in("severity", ["warning", "critical"]);
  else if (sp.sev) q = q.eq("severity", sp.sev);
  if (sp.status) q = q.eq("current_status", sp.status);
  if (sp.item) q = q.contains("item_ids", [sp.item]);
  if (sp.from) q = q.gte("occurred_at", sp.from);
  if (sp.to) q = q.lt("occurred_at", new Date(new Date(sp.to).getTime() + 86400000).toISOString());
  if (sp.q?.trim()) q = q.textSearch("search", sp.q.trim().split(/\s+/).map((w) => `${w.replace(/[^\p{L}\p{N}]/gu, "")}:*`).filter((w) => w.length > 2).join(" & "), { config: "simple" });
  else q = q.not("category", "eq", "catalogue");   // catalogue edits are visible when filtered for

  const [{ data, count, error }, { data: people }, { data: items }] = await Promise.all([
    q,
    supabase.from("memberships").select("user_id, profiles!membership_profile(full_name)").eq("org_id", s.org.id),
    sp.item ? supabase.from("items").select("id, name").eq("id", sp.item) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  if (error) throw new Error(error.message);
  const ppl = [...new Map((people ?? []).map((p) => [p.user_id, (p as unknown as { profiles: { full_name: string } }).profiles?.full_name])).entries()]
    .filter(([, n]) => n).map(([id, name]) => ({ id, name: name as string })).sort((a, b) => a.name.localeCompare(b.name));

  const params = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "event") as [string, string][]);
  const link = (extra: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(extra)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    const str = p.toString();
    return `/activity${str ? `?${str}` : ""}`;
  };
  const mf = { currency: s.org.currency_code, locale: s.org.locale };

  return (
    <div className={sp.event ? "lg:pr-[min(560px,45vw)]" : ""}>
      <PageHead title="Activity" sub={`Everything that happens to stock, as it happens.${count !== null ? ` ${count.toLocaleString("en-IN")} events match.` : ""}`} />
      <Filters
        outlets={s.outlets} depts={s.operateDepts.map((d) => ({ id: d.id, name: s.outlets.length > 1 ? `${d.name}, ${d.outlet_name}` : d.name, outlet_id: d.outlet_id }))}
        people={ppl} item={items?.[0] ?? null} />
      <ActivityList rows={(data ?? []) as unknown as ActivityRow[]} mf={mf} hrefFor={(id) => link({ event: id })} />
      <div className="mt-6 flex justify-between">
        {page > 0 ? <Link className="font-semibold underline underline-offset-4" href={link({ page: String(page - 1) })}>Newer</Link> : <span />}
        {count !== null && (page + 1) * PAGE < count && <Link className="font-semibold underline underline-offset-4" href={link({ page: String(page + 1) })}>Older</Link>}
      </div>

      {sp.event && (
        <aside className="fixed inset-0 z-40 lg:inset-y-0 lg:left-auto lg:w-[min(560px,45vw)] bg-steel lg:bg-plate lg:border-l border-line overflow-y-auto drawer-in" aria-label="Event details">
          <div className="sticky top-0 z-10 flex justify-between items-center px-5 h-14 bg-inherit border-b border-line">
            <Link href={`/activity/${sp.event}`} className="text-ink-2 underline underline-offset-4 text-sm">Open full page</Link>
            <Link href={link({})} scroll={false} className="font-semibold" aria-label="Close details">Close</Link>
          </div>
          <div className="p-5 pb-24"><EventDetail id={sp.event} s={s} /></div>
        </aside>
      )}
    </div>
  );
}
