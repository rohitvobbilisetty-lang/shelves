import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { ReportForm, type ReportItem } from "./form";

export const metadata = { title: "Report damage or wastage" };

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ item?: string }> }) {
  const s = await requireSession();
  const { item } = await searchParams;
  const supabase = await supabaseServer();
  const ids = s.operateDepts.map((d) => d.id);
  const [{ data: points }, { data: items }, { data: assets }] = await Promise.all([
    supabase.from("stock_overview").select("stock_point_id, item_id, sku, item_name, stock_unit, qty, avg_cost, department_name, location_name, outlet_name, category_kind, requires_approval")
      .eq("org_id", s.org.id).eq("is_active", true).eq("item_status", "active").in("department_id", ids).order("item_name"),
    supabase.from("items").select("id, purchase_unit, purchase_factor, consumption_unit, consumption_factor, purchase_price, allow_decimal, track_assets").eq("org_id", s.org.id),
    supabase.from("assets").select("id, stock_point_id, asset_tag, condition").eq("org_id", s.org.id),
  ]);
  const im = new Map((items ?? []).map((i) => [i.id, i]));
  const list: ReportItem[] = (points ?? []).map((p) => {
    const i = im.get(p.item_id)!;
    return {
      ...p, qty: Number(p.qty), avg_cost: Number(p.avg_cost) || (Number(i.purchase_price ?? 0) / Number(i.purchase_factor)),
      purchase_unit: i.purchase_unit, purchase_factor: Number(i.purchase_factor),
      consumption_unit: i.consumption_unit, consumption_factor: i.consumption_factor ? Number(i.consumption_factor) : null,
      allow_decimal: i.allow_decimal, assets: (assets ?? []).filter((a) => a.stock_point_id === p.stock_point_id),
    };
  });
  return (
    <ReportForm items={list} orgId={s.org.id} threshold={s.org.incident_approval_threshold} isOwner={s.isOwner}
      mf={{ currency: s.org.currency_code, locale: s.org.locale }} multiDept={new Set(list.map((l) => l.department_name)).size > 1}
      preselect={item ?? null} />
  );
}
