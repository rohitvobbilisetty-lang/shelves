import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { ActivityList, type ActivityRow } from "@/components/activity-list";
import { Chip, Figure } from "@/components/ui";
import { ago, dateOnly, dateTime, money, MOVEMENT_LABEL, qty, signedQty } from "@/lib/format";
import { TransferForm } from "./transfer";

export const metadata = { title: "Item" };

const CONDITION: Record<string, string> = { new: "New", good: "Good", fair: "Fair", poor: "Poor", damaged: "Damaged", out_of_service: "Out of service", disposed: "Disposed" };
const MAINT: Record<string, string> = { ok: "No work due", due: "Service due", in_maintenance: "Being repaired", awaiting_parts: "Waiting for parts" };

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requireSession();
  const supabase = await supabaseServer();
  const mf = { currency: s.org.currency_code, locale: s.org.locale };

  const { data: item } = await supabase.from("items")
    .select("*, categories(name)").eq("id", id).eq("org_id", s.org.id).maybeSingle();
  if (!item) notFound();

  const [{ data: points }, { data: moves }, { data: events }, { data: assets }, { data: supplierItems }, { data: locations }] = await Promise.all([
    supabase.from("stock_overview").select("stock_point_id, location_id, location_name, department_id, department_name, outlet_name, qty, avg_cost, value, min_qty, par_qty, is_low, last_counted_at").eq("item_id", id).order("department_name"),
    supabase.from("stock_movements")
      .select("id, movement_type, qty, total_value, qty_after, created_at, reason, reverses_movement_id, location_id, locations!stock_movements_location_id_fkey(name), actor:profiles!movement_actor_profile(full_name)")
      .eq("item_id", id).order("created_at", { ascending: false }).limit(40),
    supabase.from("activity_feed").select("id, event_type, category, title, description, severity, status, current_status, occurred_at, actor_id, actor_name, department_name, outlet_name, metadata")
      .contains("item_ids", [id]).order("occurred_at", { ascending: false }).limit(12),
    item.track_assets ? supabase.from("assets").select("id, asset_tag, serial_number, condition, maintenance_status, last_serviced_on, notes").eq("item_id", id).order("asset_tag") : Promise.resolve({ data: [] }),
    supabase.from("supplier_items").select("supplier_description, invoice_unit, units_per_invoice_unit, last_unit_price, confirmed_count, last_confirmed_at, suppliers(name)").eq("item_id", id).order("last_confirmed_at", { ascending: false }),
    supabase.from("locations").select("id, name, department_id, departments(name)").eq("org_id", s.org.id).eq("is_active", true).order("name"),
  ]);

  const pts = points ?? [];
  const onHand = pts.reduce((a, p) => a + Number(p.qty), 0);
  const value = pts.reduce((a, p) => a + Number(p.value), 0);
  const avg = onHand > 0 ? value / onHand : Number(item.purchase_price ?? 0) / Number(item.purchase_factor);
  const operate = new Set(s.operateDepts.map((d) => d.id));
  const movable = pts.filter((p) => operate.has(p.department_id) && Number(p.qty) > 0)
    .map((p) => ({ id: p.stock_point_id, label: `${p.location_name}, ${p.department_name}`, qty: Number(p.qty), location_id: p.location_id }));
  const dests = (locations ?? []).filter((l) => operate.has(l.department_id))
    .map((l) => ({ id: l.id, label: `${l.name}, ${(l as unknown as { departments: { name: string } }).departments?.name}` }));

  return (
    <div className="max-w-5xl">
      <Link href="/stock" className="text-ink-2 underline underline-offset-4">All stock</Link>
      <header className="mt-3">
        <h1 className="t-shout text-5xl md:text-6xl leading-none">{item.name}</h1>
        <p className="mt-2 text-ink-2">
          {(item as unknown as { categories: { name: string } }).categories?.name}, SKU {item.sku}. Counted in {item.stock_unit}; bought by the {item.purchase_unit}
          {Number(item.purchase_factor) !== 1 && !item.purchase_unit.includes("(") && ` of ${qty(item.purchase_factor, item.stock_unit)}`}
          {item.consumption_unit && `; used in ${item.consumption_unit}`}.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {item.requires_approval && <Chip tone="hold">Every adjustment needs approval</Chip>}
          {item.track_expiry && <Chip>Tracks expiry</Chip>}
          {item.track_condition && <Chip>Tracks condition</Chip>}
          {item.track_assets && <Chip>Individually tagged</Chip>}
          {item.status === "archived" && <Chip tone="short">Archived</Chip>}
        </div>
      </header>

      <div className="mt-8 grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-5 border-y border-line py-5">
        <Figure label="On hand" value={qty(onHand, item.stock_unit)} />
        <Figure label="Value" value={money(value, mf)} />
        <Figure label={`Average cost per ${item.stock_unit}`} value={money(avg, mf, { decimals: 2 })} />
        <Figure label={`Last price per ${item.purchase_unit}`} value={item.purchase_price !== null ? money(item.purchase_price, mf, { decimals: 2 }) : "—"} />
      </div>

      <section className="mt-10">
        <h2 className="t-title text-2xl">Where it is</h2>
        <table className="mt-2 w-full text-left text-[15px]">
          <thead className="t-label text-ink-3"><tr className="border-b border-line"><th className="py-2 font-semibold">Location</th><th className="py-2 font-semibold text-right">On hand</th><th className="py-2 font-semibold text-right hidden sm:table-cell">Min / par</th><th className="py-2 font-semibold text-right">Last counted</th></tr></thead>
          <tbody className="divide-y divide-line">
            {pts.map((p) => (
              <tr key={p.stock_point_id}>
                <td className="py-2.5">{p.location_name}<span className="block text-sm text-ink-3">{p.department_name}{s.outlets.length > 1 ? `, ${p.outlet_name}` : ""}</span></td>
                <td className={`py-2.5 text-right t-num font-semibold ${p.is_low ? "text-short" : ""}`}>{qty(p.qty, item.stock_unit)}</td>
                <td className="py-2.5 text-right t-num text-ink-2 hidden sm:table-cell">{p.min_qty !== null ? `${qty(p.min_qty)} / ${qty(p.par_qty)}` : "—"}</td>
                <td className="py-2.5 text-right text-ink-2">{p.last_counted_at ? ago(p.last_counted_at) : "Never"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {movable.length > 0 && dests.length > 1 && <TransferForm from={movable} to={dests} unit={item.stock_unit} />}
      </section>

      {(assets ?? []).length > 0 && (
        <section className="mt-10">
          <h2 className="t-title text-2xl">Equipment</h2>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {(assets ?? []).map((a) => (
              <li key={a.id} className="py-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="font-semibold t-num">{a.asset_tag}</span>
                {a.serial_number && <span className="text-ink-3 text-sm">Serial {a.serial_number}</span>}
                <Chip tone={["damaged", "out_of_service"].includes(a.condition) ? "short" : a.condition === "poor" ? "hold" : "ok"}>{CONDITION[a.condition]}</Chip>
                <span className="text-ink-2">{MAINT[a.maintenance_status]}{a.last_serviced_on ? `, last serviced ${dateOnly(a.last_serviced_on, s.org.timezone)}` : ""}</span>
                {a.notes && <span className="basis-full text-ink-2 text-[15px]">{a.notes}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mt-10 grid gap-10 lg:grid-cols-[3fr_2fr]">
        <section>
          <h2 className="t-title text-2xl">Stock ledger</h2>
          <p className="text-ink-3 text-sm">Every change to this item, newest first. Entries are never edited; mistakes are reversed.</p>
          <div className="overflow-x-auto">
            <table className="mt-2 w-full min-w-[480px] text-left text-[15px]">
              <thead className="t-label text-ink-3"><tr className="border-b border-line"><th className="py-2 font-semibold">When</th><th className="py-2 font-semibold">What</th><th className="py-2 font-semibold text-right">Change</th><th className="py-2 font-semibold text-right">Balance</th></tr></thead>
              <tbody className="divide-y divide-line">
                {(moves ?? []).map((m) => {
                  const mm = m as unknown as { locations: { name: string } | null; actor: { full_name: string } | null };
                  return (
                    <tr key={m.id}>
                      <td className="py-2 whitespace-nowrap text-ink-2 align-top">{dateTime(m.created_at, s.org.timezone)}</td>
                      <td className="py-2 align-top">{MOVEMENT_LABEL[m.movement_type] ?? m.movement_type}{m.reverses_movement_id && " (reversal)"}
                        <span className="block text-sm text-ink-3">{mm.locations?.name}{mm.actor ? `, ${mm.actor.full_name}` : ""}</span></td>
                      <td className={`py-2 text-right t-num align-top ${Number(m.qty) < 0 ? "text-short" : "text-surplus"}`}>{signedQty(m.qty)}<span className="block text-sm text-ink-3">{money(m.total_value, mf, { sign: true })}</span></td>
                      <td className="py-2 text-right t-num align-top">{qty(m.qty_after)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {(moves ?? []).length === 0 && <p className="mt-3 text-ink-3">No stock has moved yet.</p>}
        </section>
        <div className="space-y-10">
          <section>
            <h2 className="t-title text-2xl">Recent activity</h2>
            <ActivityList rows={(events ?? []) as unknown as ActivityRow[]} mf={mf} compact hrefFor={(e) => `/activity?event=${e}`} />
            <Link href={`/activity?item=${id}`} className="mt-3 inline-block font-semibold underline underline-offset-4">All activity for this item</Link>
          </section>
          {(supplierItems ?? []).length > 0 && (
            <section>
              <h2 className="t-title text-2xl">How suppliers name it</h2>
              <p className="text-ink-3 text-sm">Learned from confirmed deliveries, so the next invoice matches on its own.</p>
              <ul className="mt-2 divide-y divide-line border-y border-line">
                {(supplierItems ?? []).map((x, i) => (
                  <li key={i} className="py-2.5">
                    <span className="block">“{x.supplier_description}”</span>
                    <span className="text-sm text-ink-3">{(x as unknown as { suppliers: { name: string } }).suppliers?.name}, confirmed {x.confirmed_count}×{x.last_unit_price !== null ? `, last ${money(x.last_unit_price, mf, { decimals: 2 })} per ${x.invoice_unit ?? "unit"}` : ""}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
