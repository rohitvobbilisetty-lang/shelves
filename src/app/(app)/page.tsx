import Link from "next/link";
import { requireSession, type Session } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { startCount } from "./count/actions";
import { ago, money, qty } from "@/lib/format";
import { Chip, Figure } from "@/components/ui";
import { ActivityList, type ActivityRow } from "@/components/activity-list";
import { TrendChart } from "@/components/trend-chart";

export const metadata = { title: "Today" };

type Dash = {
  inventory_value: number; items: number; low_stock: number; purchases: number; purchases_prev: number;
  wastage: number; usage: number; unexplained: number; discrepancies: number; pending_approvals: number; pending_value: number;
  open_counts: number;
  series: { day: string; value: number; purchases: number; wastage: number }[];
  departments: { id: string; name: string; outlet: string; value: number; items: number; low: number; last_count: string | null; open_count: string | null; wastage: number; unexplained: number; overdue: boolean }[];
  suppliers: { id: string; name: string; deliveries: number; value: number; mismatches: number; price_changes: number; last_delivery: string }[];
};

export default async function Today({ searchParams }: { searchParams: Promise<{ outlet?: string }> }) {
  const s = await requireSession();
  const now = new Date().getTime();
  const supabase = await supabaseServer();
  const { outlet: outletParam } = await searchParams;
  const mf = { currency: s.org.currency_code, locale: s.org.locale };
  const deptIds = s.operateDepts.map((d) => d.id);

  // outlet managers are scoped to their outlet; owners can isolate one
  const managerOutlet = s.role === "outlet_manager" || (s.role === "manager" && s.memberships.every((m) => m.outlet_id))
    ? s.memberships.find((m) => m.outlet_id)?.outlet_id ?? null : null;
  const outlet = managerOutlet ?? (outletParam && s.outlets.some((o) => o.id === outletParam) ? outletParam : null);

  const [{ data: open }, { data: lastCounts }, { data: low }, { data: recent }, dash] = await Promise.all([
    supabase.from("count_sessions").select("id, department_id, started_at, last_activity_at, started_by, profiles!count_started_profile(full_name)")
      .eq("status", "in_progress").in("department_id", deptIds),
    supabase.from("count_sessions").select("department_id, submitted_at").eq("status", "submitted").in("department_id", deptIds)
      .order("submitted_at", { ascending: false }).limit(50),
    supabase.from("stock_overview").select("stock_point_id, item_id, item_name, qty, min_qty, par_qty, stock_unit, department_name")
      .eq("org_id", s.org.id).eq("is_low", true).eq("is_active", true).in("department_id", deptIds).limit(8),
    supabase.from("activity_feed").select("id, event_type, category, title, description, severity, status, current_status, occurred_at, actor_id, actor_name, department_name, metadata")
      .eq("org_id", s.org.id).order("occurred_at", { ascending: false }).limit(s.isManagement ? 8 : 6),
    s.isManagement ? supabase.rpc("dashboard", { p_org: s.org.id, p_outlet: outlet }).then((r) => r.data as Dash) : Promise.resolve(null),
  ]);

  const openByDept = new Map((open ?? []).map((o) => [o.department_id, o]));
  const lastByDept = new Map<string, string>();
  for (const c of lastCounts ?? []) if (!lastByDept.has(c.department_id)) lastByDept.set(c.department_id, c.submitted_at);
  const myDepts = s.isManagement ? [] : s.operateDepts;
  const single = s.operateDepts.length === 1 ? s.operateDepts[0] : null;
  const firstOpen = (open ?? []).find((o) => !s.isManagement || o.started_by === s.userId) ?? (single ? openByDept.get(single.id) : undefined);
  const hour = Number(new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: s.org.timezone }));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  const countLine = firstOpen
    ? `${s.operateDepts.find((d) => d.id === firstOpen.department_id)?.name} count is open. Pick up where you left off.`
    : single
      ? lastByDept.get(single.id) ? `${single.name} last counted ${ago(lastByDept.get(single.id))}.` : `${single.name} has not been counted yet.`
      : `Choose a department and start counting.`;

  return (
    <div className="space-y-10">
      <div>
        <p className="text-ink-2 text-lg">{greeting}, {s.name.split(" ")[0]}.</p>
      </div>

      {/* The three verbs */}
      <section aria-label="Actions" className="grid gap-3 sm:grid-cols-3">
        {firstOpen ? (
          <Link href={`/count/${firstOpen.id}`} className="group block">
            <Verb verb="Count it." line={countLine} tone="orange" status="Resume count" />
          </Link>
        ) : single ? (
          <form action={startCount}>
            <input type="hidden" name="department" value={single.id} />
            <button className="block w-full text-left"><Verb verb="Count it." line={countLine} tone="orange" status={`Start ${single.name} count`} /></button>
          </form>
        ) : (
          <Link href="/count" className="block"><Verb verb="Count it." line={countLine} tone="orange" status="Start a count" /></Link>
        )}
        <Link href="/report" className="block">
          <Verb verb="Report it." line="Breakage, spoilage, spills, anything lost. Photo, item, quantity, done." tone="ink" status="Report damage or wastage" />
        </Link>
        {s.receiveDepts.length > 0 ? (
          <Link href="/receive/new" className="block">
            <Verb verb="Receive it." line="Photograph the invoice. Check what actually arrived." tone="plate" status="Receive a delivery" />
          </Link>
        ) : (
          <div aria-disabled className="opacity-55"><Verb verb="Receive it." line="Ask a manager to give you receiving rights." tone="plate" status="Not set up for you" /></div>
        )}
      </section>

      {s.isManagement && dash ? <ManagementView s={s} dash={dash} outlet={outlet} managerOutlet={!!managerOutlet} recent={(recent ?? []) as unknown as ActivityRow[]} />
        : (
        <div className="grid gap-10 lg:grid-cols-[1.2fr_1fr]">
          <section>
            <h2 className="t-title text-2xl">Your departments</h2>
            <ul className="mt-4 divide-y divide-line border-y border-line">
              {myDepts.map((d) => {
                const o = openByDept.get(d.id);
                const last = lastByDept.get(d.id);
                return (
                  <li key={d.id} className="py-4 flex items-center gap-4">
                    <div className="flex-1">
                      <p className="font-semibold text-lg">{d.name}</p>
                      <p className="text-ink-3">{d.outlet_name}. {last ? `Counted ${ago(last)}` : "Not counted yet"}.</p>
                    </div>
                    {o ? <Link href={`/count/${o.id}`}><Chip tone="live">Count open</Chip></Link>
                      : last && now - new Date(last).getTime() > s.org.count_overdue_days * 86400000 ? <Chip tone="hold">Count due</Chip> : <Chip tone="ok">Up to date</Chip>}
                  </li>
                );
              })}
            </ul>
            {(low ?? []).length > 0 && (
              <>
                <h2 className="t-title text-2xl mt-10">Running low</h2>
                <ul className="mt-4 divide-y divide-line border-y border-line">
                  {(low ?? []).map((l) => (
                    <li key={l.stock_point_id} className="py-3 flex items-baseline justify-between gap-4">
                      <Link href={`/stock/${l.item_id}`} className="font-medium hover:underline">{l.item_name}</Link>
                      <span className="text-short t-num whitespace-nowrap">{qty(l.qty, l.stock_unit)} <span className="text-ink-3 font-normal">of min {qty(l.min_qty)}</span></span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
          <section>
            <div className="flex items-baseline justify-between">
              <h2 className="t-title text-2xl">Recently</h2>
              <Link href="/activity" className="text-ink-2 underline underline-offset-4">All activity</Link>
            </div>
            <ActivityList rows={(recent ?? []) as unknown as ActivityRow[]} compact mf={mf} />
          </section>
        </div>
      )}
    </div>
  );
}

function Verb({ verb, line, tone, status }: { verb: string; line: string; tone: "orange" | "ink" | "plate"; status: string }) {
  const t = tone === "orange" ? "bg-orange text-white" : tone === "ink" ? "bg-ink text-steel" : "bg-plate text-ink border border-line-2";
  return (
    <div className={`${t} rounded-tile p-5 sm:p-6 min-h-[168px] sm:min-h-[240px] flex flex-col justify-between transition-transform active:scale-[0.985]`}>
      <p className="t-shout text-[3.25rem] sm:text-[3.6rem] xl:text-[4.5rem]">{verb}</p>
      <div>
        <p className={`text-[15px] leading-snug ${tone === "plate" ? "text-ink-2" : "opacity-85"}`}>{line}</p>
        <p className="mt-3 font-semibold underline underline-offset-4 decoration-2">{status}</p>
      </div>
    </div>
  );
}

function ManagementView({ s, dash, outlet, managerOutlet, recent }: { s: Session; dash: Dash; outlet: string | null; managerOutlet: boolean; recent: ActivityRow[] }) {
  const mf = { currency: s.org.currency_code, locale: s.org.locale };
  const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);
  const purchasesDelta = pct(Number(dash.purchases), Number(dash.purchases_prev));
  return (
    <div className="space-y-12">
      <section>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="t-title text-3xl">{outlet ? s.outlets.find((o) => o.id === outlet)?.name : "All outlets"}, last 30 days</h2>
          {!managerOutlet && s.outlets.length > 1 && (
            <nav className="flex gap-1 rounded-full bg-steel-2 p-1" aria-label="Outlet">
              <Link href="/" className={`rounded-full px-3 py-1.5 text-sm font-semibold ${!outlet ? "bg-white" : "text-ink-2"}`}>All</Link>
              {s.outlets.map((o) => (
                <Link key={o.id} href={`/?outlet=${o.id}`} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${outlet === o.id ? "bg-white" : "text-ink-2"}`}>{o.name}</Link>
              ))}
            </nav>
          )}
        </div>
        <div className="mt-6 grid grid-cols-2 lg:grid-cols-5 gap-x-6 gap-y-8 border-y border-line py-6">
          <Figure label="Stock on hand" value={money(dash.inventory_value, mf, { compact: true })} note={`${dash.items} items`} />
          <Figure label="Purchases" value={money(dash.purchases, mf, { compact: true })} note={purchasesDelta === null ? "No earlier period" : `${purchasesDelta > 0 ? "+" : ""}${purchasesDelta}% vs previous 30 days`} />
          <Figure label="Wastage reported" value={money(dash.wastage, mf, { compact: true })} tone={Number(dash.wastage) > 0 ? "short" : undefined}
            note={Number(dash.purchases) > 0 ? `${((Number(dash.wastage) / Number(dash.purchases)) * 100).toFixed(1)}% of purchases` : undefined} />
          <Figure label="Unexplained variance" value={money(dash.unexplained, mf, { compact: true })} tone={Number(dash.unexplained) > 0 ? "short" : undefined}
            note={`${dash.discrepancies} flagged count lines`} />
          <Link href="/approvals" className="block hover:bg-steel-2 -m-2 p-2 rounded-lg">
            <Figure label="Waiting for approval" value={String(dash.pending_approvals)} tone={dash.pending_approvals ? "hold" : undefined} note={money(dash.pending_value, mf) + " held"} />
          </Link>
        </div>
      </section>

      <section className="grid gap-10 lg:grid-cols-[1.4fr_1fr]">
        <div>
          <h2 className="t-title text-2xl">Stock value and purchases</h2>
          <TrendChart series={dash.series} mf={mf} />
        </div>
        <div>
          <div className="flex items-baseline justify-between">
            <h2 className="t-title text-2xl">Latest</h2>
            <Link href="/activity" className="text-ink-2 underline underline-offset-4">All activity</Link>
          </div>
          <ActivityList rows={recent} compact mf={mf} />
        </div>
      </section>

      <section>
        <h2 className="t-title text-2xl">Departments</h2>
        {dash.departments.length === 0 ? (
          <p className="mt-3 text-ink-2 max-w-prose">
            No department holds any stock yet. <Link href="/settings?tab=catalogue" className="font-semibold text-ink underline underline-offset-4">Add your items</Link> and say where each one is kept, then they show up here.
          </p>
        ) : (
        <div className="mt-4 overflow-x-auto -mx-4 px-4">
          <table className="w-full min-w-[720px] text-left">
            <thead className="text-ink-3 t-label">
              <tr className="border-b border-line">
                <th className="py-2 font-semibold">Department</th>
                <th className="py-2 font-semibold text-right">Stock value</th>
                <th className="py-2 font-semibold text-right">Wastage</th>
                <th className="py-2 font-semibold text-right">Unexplained</th>
                <th className="py-2 font-semibold text-right">Low</th>
                <th className="py-2 font-semibold pl-6">Last count</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {dash.departments.map((d) => (
                <tr key={d.id}>
                  <td className="py-3"><Link href={`/stock?dept=${d.id}`} className="font-semibold hover:underline">{d.name}</Link>{s.outlets.length > 1 && <span className="text-ink-3">, {d.outlet}</span>}</td>
                  <td className="py-3 text-right t-num">{money(d.value, mf)}</td>
                  <td className="py-3 text-right t-num text-short">{Number(d.wastage) ? money(d.wastage, mf) : "—"}</td>
                  <td className={`py-3 text-right t-num ${Number(d.unexplained) ? "text-short" : ""}`}>{Number(d.unexplained) ? money(d.unexplained, mf) : "—"}</td>
                  <td className="py-3 text-right t-num">{d.low || "—"}</td>
                  <td className="py-3 pl-6">
                    {d.open_count ? <Link href={`/count/${d.open_count}`}><Chip tone="live">Counting now</Chip></Link>
                      : d.overdue ? <Chip tone="hold">Overdue{d.last_count ? `, ${ago(d.last_count)}` : ""}</Chip>
                      : <span className="text-ink-2">{ago(d.last_count)}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </section>

      {dash.suppliers.length > 0 && (
        <section>
          <h2 className="t-title text-2xl">Suppliers</h2>
          <div className="mt-4 overflow-x-auto -mx-4 px-4">
            <table className="w-full min-w-[640px] text-left">
              <thead className="text-ink-3 t-label">
                <tr className="border-b border-line">
                  <th className="py-2 font-semibold">Supplier</th>
                  <th className="py-2 font-semibold text-right">Deliveries</th>
                  <th className="py-2 font-semibold text-right">Invoiced</th>
                  <th className="py-2 font-semibold text-right">With discrepancies</th>
                  <th className="py-2 font-semibold text-right">Price changes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {dash.suppliers.map((x) => (
                  <tr key={x.id}>
                    <td className="py-3 font-semibold">{x.name}</td>
                    <td className="py-3 text-right t-num">{x.deliveries}</td>
                    <td className="py-3 text-right t-num">{money(x.value, mf)}</td>
                    <td className="py-3 text-right t-num">{x.mismatches ? <span className="text-short">{x.mismatches} ({Math.round((x.mismatches / x.deliveries) * 100)}%)</span> : "—"}</td>
                    <td className="py-3 text-right t-num">{x.price_changes || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
