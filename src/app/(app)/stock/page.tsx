import Link from "next/link";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Chip, Empty, PageHead } from "@/components/ui";
import { ago, money, qty } from "@/lib/format";
import { StockFilters } from "./filters";

export const metadata = { title: "Stock" };

type Row = {
  stock_point_id: string; item_id: string; sku: string; item_name: string; stock_unit: string; category_name: string;
  location_name: string; department_id: string; department_name: string; outlet_name: string;
  qty: number; value: number; min_qty: number | null; par_qty: number | null; is_low: boolean; last_counted_at: string | null; requires_approval: boolean;
};

export default async function StockPage({ searchParams }: { searchParams: Promise<{ dept?: string; q?: string; low?: string }> }) {
  const s = await requireSession();
  const sp = await searchParams;
  const supabase = await supabaseServer();
  let q = supabase.from("stock_overview")
    .select("stock_point_id, item_id, sku, item_name, stock_unit, category_name, location_name, department_id, department_name, outlet_name, qty, value, min_qty, par_qty, is_low, last_counted_at, requires_approval")
    .eq("org_id", s.org.id).eq("is_active", true).eq("item_status", "active")
    .order("department_name").order("category_name").order("item_name").limit(1000);
  if (sp.dept) q = q.eq("department_id", sp.dept);
  if (sp.low) q = q.eq("is_low", true);
  if (sp.q?.trim()) q = q.or(`item_name.ilike.%${sp.q.trim().replace(/[%,()]/g, "")}%,sku.ilike.%${sp.q.trim().replace(/[%,()]/g, "")}%`);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Row[];
  const mf = { currency: s.org.currency_code, locale: s.org.locale };
  const multiOutlet = s.outlets.length > 1;

  const groups = new Map<string, { title: string; rows: Row[]; value: number }>();
  for (const r of rows) {
    const key = r.department_id;
    const g = groups.get(key) ?? { title: multiOutlet ? `${r.department_name}, ${r.outlet_name}` : r.department_name, rows: [], value: 0 };
    g.rows.push(r); g.value += Number(r.value);
    groups.set(key, g);
  }
  const total = rows.reduce((a, r) => a + Number(r.value), 0);
  const low = rows.filter((r) => r.is_low).length;

  return (
    <div>
      <PageHead title="Stock" sub={<>What you hold right now, at average cost. <span className="t-num font-semibold text-ink">{money(total, mf)}</span> across {rows.length} stock lines{low ? <>, <span className="text-short font-semibold">{low} below minimum</span></> : null}.</>} />
      <StockFilters depts={s.operateDepts.map((d) => ({ id: d.id, name: multiOutlet ? `${d.name}, ${d.outlet_name}` : d.name }))} />
      {rows.length === 0 ? <Empty title="Nothing matches">Try a different search or department.</Empty> : (
        <div className="space-y-10">
          {[...groups.entries()].map(([id, g]) => (
            <section key={id}>
              <div className="flex items-baseline justify-between border-b-2 border-ink pb-1.5">
                <h2 className="t-title text-2xl">{g.title}</h2>
                <span className="t-num font-semibold">{money(g.value, mf)}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-[15px]">
                  <thead className="t-label text-ink-3">
                    <tr className="border-b border-line">
                      <th className="py-2 font-semibold">Item</th><th className="py-2 font-semibold">Where</th>
                      <th className="py-2 font-semibold text-right">On hand</th><th className="py-2 font-semibold text-right">Min / par</th>
                      <th className="py-2 font-semibold text-right">Value</th><th className="py-2 font-semibold text-right">Last counted</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {g.rows.map((r) => (
                      <tr key={r.stock_point_id} className="hover:bg-plate">
                        <td className="py-2.5 pr-3">
                          <Link href={`/stock/${r.item_id}`} className="font-semibold hover:underline underline-offset-4">{r.item_name}</Link>
                          <span className="block text-sm text-ink-3">{r.category_name}, {r.sku}</span>
                        </td>
                        <td className="py-2.5 pr-3 text-ink-2">{r.location_name}</td>
                        <td className={`py-2.5 text-right t-num font-semibold ${r.is_low ? "text-short" : ""}`}>
                          {qty(r.qty, r.stock_unit)}{r.is_low && <span className="block"><Chip tone="short">Below minimum</Chip></span>}
                        </td>
                        <td className="py-2.5 text-right t-num text-ink-2">{r.min_qty !== null ? `${qty(r.min_qty)} / ${qty(r.par_qty)}` : "—"}</td>
                        <td className="py-2.5 text-right t-num">{money(r.value, mf)}</td>
                        <td className="py-2.5 text-right text-ink-2 whitespace-nowrap">{r.last_counted_at ? ago(r.last_counted_at) : "Never"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
