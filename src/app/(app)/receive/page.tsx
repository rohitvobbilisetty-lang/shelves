import Link from "next/link";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { ButtonLink, Chip, Empty, PageHead } from "@/components/ui";
import { ago, dateOnly, money, qty } from "@/lib/format";
import { claudeConfigured } from "@/lib/receiving/claude";

export const metadata = { title: "Deliveries" };

export default async function ReceivePage() {
  const s = await requireSession();
  const supabase = await supabaseServer();
  const mf = { currency: s.org.currency_code, locale: s.org.locale };
  const [{ data: drafts }, { data: recent }, { data: pos }] = await Promise.all([
    supabase.from("receipts").select("id, invoice_number, invoice_total, created_at, supplier_name_raw, suppliers(name), departments(name), receipt_lines(match_status)")
      .eq("org_id", s.org.id).eq("status", "draft").order("created_at", { ascending: false }),
    supabase.from("receipts").select("id, invoice_number, invoice_total, invoice_date, posted_at, status, suppliers(name), departments(name), poster:profiles!receipt_poster_profile(full_name)")
      .eq("org_id", s.org.id).in("status", ["posted"]).order("posted_at", { ascending: false }).limit(25),
    supabase.from("purchase_orders").select("id, po_number, expected_on, status, suppliers(name), departments(name), purchase_order_lines(id, ordered_qty, items(name, stock_unit))")
      .eq("org_id", s.org.id).in("status", ["sent", "partially_received"]).order("expected_on"),
  ]);
  const { data: progress } = await supabase.from("purchase_order_progress").select("po_line_id, outstanding_qty").in("po_id", (pos ?? []).map((p) => p.id));
  const outstanding = new Map((progress ?? []).map((p) => [p.po_line_id, Number(p.outstanding_qty)]));
  type J = { suppliers: { name: string } | null; departments: { name: string } | null };

  return (
    <div className="max-w-5xl">
      <PageHead title="Deliveries" sub={claudeConfigured() ? "Photograph the invoice when goods arrive. SHELVES reads it, you check what actually came off the van." : "Photograph the invoice when goods arrive, enter its lines, and check what actually came off the van."}
        action={s.receiveDepts.length ? <ButtonLink href="/receive/new" size="lg">Receive a delivery</ButtonLink> : undefined} />

      {(drafts ?? []).length > 0 && (
        <section className="mb-10">
          <h2 className="t-title text-2xl">Being checked</h2>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {(drafts ?? []).map((r) => {
              const j = r as unknown as J & { receipt_lines: { match_status: string }[] };
              const open = j.receipt_lines.filter((l) => l.match_status === "unmatched" || l.match_status === "suggested").length;
              return (
                <li key={r.id}>
                  <Link href={`/receive/${r.id}`} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-3 hover:bg-plate px-1">
                    <span className="font-semibold">{j.suppliers?.name ?? r.supplier_name_raw ?? "Unknown supplier"}</span>
                    <span className="text-ink-2">{r.invoice_number ? `Invoice ${r.invoice_number}` : "No invoice number yet"}, {j.departments?.name}</span>
                    {open > 0 ? <Chip tone="hold">{open} line{open === 1 ? "" : "s"} to check</Chip> : <Chip tone="ok">Ready to post</Chip>}
                    <span className="ml-auto text-sm text-ink-3">{ago(r.created_at)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {(pos ?? []).length > 0 && (
        <section className="mb-10">
          <h2 className="t-title text-2xl">Expected</h2>
          <p className="text-ink-3 text-sm">Open purchase orders. A delivery against one is compared line by line.</p>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {(pos ?? []).map((p) => {
              const j = p as unknown as J & { purchase_order_lines: { id: string; ordered_qty: number; items: { name: string; stock_unit: string } }[] };
              const left = j.purchase_order_lines.filter((l) => (outstanding.get(l.id) ?? Number(l.ordered_qty)) > 0);
              return (
                <li key={p.id} className="py-3 px-1">
                  <div className="flex flex-wrap items-baseline gap-x-4">
                    <span className="font-semibold">{p.po_number}</span>
                    <span className="text-ink-2">{j.suppliers?.name}, {j.departments?.name}</span>
                    {p.status === "partially_received" && <Chip tone="hold">Partly received</Chip>}
                    <span className="ml-auto text-sm text-ink-3">{p.expected_on ? `Due ${dateOnly(p.expected_on, s.org.timezone)}` : ""}</span>
                  </div>
                  <p className="mt-1 text-[15px] text-ink-2">Still to come: {left.map((l) => `${l.items.name} ${qty(outstanding.get(l.id) ?? l.ordered_qty, l.items.stock_unit)}`).join(", ") || "nothing"}</p>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section>
        <h2 className="t-title text-2xl">Received</h2>
        {(recent ?? []).length === 0 ? <Empty title="No deliveries yet">Received deliveries appear here with their invoices.</Empty> : (
          <div className="overflow-x-auto">
            <table className="mt-2 w-full min-w-[560px] text-left text-[15px]">
              <thead className="t-label text-ink-3"><tr className="border-b border-line"><th className="py-2 font-semibold">Supplier</th><th className="py-2 font-semibold">Invoice</th><th className="py-2 font-semibold">Received by</th><th className="py-2 font-semibold text-right">Total</th><th className="py-2 font-semibold text-right">When</th></tr></thead>
              <tbody className="divide-y divide-line">
                {(recent ?? []).map((r) => {
                  const j = r as unknown as J & { poster: { full_name: string } | null };
                  return (
                    <tr key={r.id} className="hover:bg-plate">
                      <td className="py-2.5"><Link href={`/receive/${r.id}`} className="font-semibold hover:underline underline-offset-4">{j.suppliers?.name}</Link><span className="block text-sm text-ink-3">{j.departments?.name}</span></td>
                      <td className="py-2.5 t-num">{r.invoice_number}</td>
                      <td className="py-2.5 text-ink-2">{j.poster?.full_name}</td>
                      <td className="py-2.5 text-right t-num">{money(r.invoice_total, mf)}</td>
                      <td className="py-2.5 text-right text-ink-2 whitespace-nowrap">{ago(r.posted_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
