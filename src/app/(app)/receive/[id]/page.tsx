import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Chip } from "@/components/ui";
import { dateTime, money, qty } from "@/lib/format";
import { Review, type ReviewLine } from "./review";
import { ReverseReceipt } from "./reverse";
import type { InvoiceExtraction } from "@/lib/receiving/extraction";

export const metadata = { title: "Delivery" };

export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ read?: string }> }) {
  const [{ id }, { read }] = await Promise.all([params, searchParams]);
  const s = await requireSession();
  const supabase = await supabaseServer();
  const mf = { currency: s.org.currency_code, locale: s.org.locale };

  const { data: r } = await supabase.from("receipts")
    .select("*, suppliers(name), departments(name), documents(storage_path, mime_type, extraction, status, extraction_error), purchase_orders(po_number), poster:profiles!receipt_poster_profile(full_name)")
    .eq("id", id).maybeSingle();
  if (!r) notFound();
  const j = r as unknown as {
    suppliers: { name: string } | null; departments: { name: string } | null; purchase_orders: { po_number: string } | null;
    documents: { storage_path: string; mime_type: string; extraction: InvoiceExtraction | null; status: string; extraction_error: string | null } | null;
    poster: { full_name: string } | null;
  };
  const docUrl = j.documents ? (await supabase.storage.from("invoices").createSignedUrl(j.documents.storage_path, 3600)).data?.signedUrl ?? null : null;
  const { data: lines } = await supabase.from("receipt_lines").select("*, items(name, sku, stock_unit, purchase_unit, purchase_factor)").eq("receipt_id", id).order("line_no");
  const canReceive = s.receiveDepts.some((d) => d.id === r.department_id);

  if (r.status !== "draft" || !canReceive) {
    return (
      <div className="max-w-4xl">
        <Link href="/receive" className="text-ink-2 underline underline-offset-4">All deliveries</Link>
        <h1 className="mt-3 t-shout text-5xl leading-none">{j.suppliers?.name ?? r.supplier_name_raw ?? "Delivery"}</h1>
        <p className="mt-2 text-ink-2">Invoice {r.invoice_number ?? "without a number"}{r.invoice_date ? `, dated ${r.invoice_date}` : ""}, for {j.departments?.name}.
          {r.status === "posted" && <> Received by {j.poster?.full_name} on {dateTime(r.posted_at, s.org.timezone)}.</>}</p>
        <div className="mt-3 flex gap-2">
          <Chip tone={r.status === "posted" ? "ok" : r.status === "cancelled" ? "neutral" : "hold"}>{r.status === "posted" ? "Received into stock" : r.status === "cancelled" ? "Discarded or reversed" : "Being checked"}</Chip>
          {j.purchase_orders && <Chip>Against {j.purchase_orders.po_number}</Chip>}
        </div>
        <div className="overflow-x-auto">
          <table className="mt-6 w-full min-w-[560px] text-left text-[15px]">
            <thead className="t-label text-ink-3"><tr className="border-b border-line"><th className="py-2 font-semibold">On invoice</th><th className="py-2 font-semibold">Received as</th><th className="py-2 font-semibold text-right">Invoiced</th><th className="py-2 font-semibold text-right">Arrived</th><th className="py-2 font-semibold text-right">Damaged</th><th className="py-2 font-semibold text-right">Line total</th></tr></thead>
            <tbody className="divide-y divide-line">
              {(lines ?? []).map((l) => {
                const it = (l as unknown as { items: { name: string; stock_unit: string } | null }).items;
                const inv = Number(l.invoice_qty ?? 0) * Number(l.units_per_invoice_unit);
                return (
                  <tr key={l.id}>
                    <td className="py-2.5">{l.description}{l.note && <span className="block text-sm text-ink-3">{l.note}</span>}</td>
                    <td className="py-2.5">{it ? <Link className="hover:underline underline-offset-4" href={`/stock/${l.item_id}`}>{it.name}</Link> : <span className="text-ink-3">Not stocked</span>}{l.is_substitution && <span className="block text-sm text-hold">Substitute</span>}</td>
                    <td className="py-2.5 text-right t-num">{it ? qty(inv, it.stock_unit) : qty(l.invoice_qty, l.invoice_unit)}</td>
                    <td className={`py-2.5 text-right t-num ${l.received_qty !== null && Number(l.received_qty) < inv ? "text-short" : ""}`}>{l.received_qty !== null ? qty(l.received_qty) : "—"}</td>
                    <td className={`py-2.5 text-right t-num ${Number(l.damaged_qty) ? "text-short" : "text-ink-3"}`}>{Number(l.damaged_qty) ? qty(l.damaged_qty) : "—"}</td>
                    <td className="py-2.5 text-right t-num">{money(l.line_total, mf)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <dl className="mt-4 ml-auto w-64 text-[15px] space-y-1">
          <div className="flex justify-between"><dt className="text-ink-2">Tax</dt><dd className="t-num">{money(r.tax_total, mf)}</dd></div>
          <div className="flex justify-between font-semibold"><dt>Invoice total</dt><dd className="t-num">{money(r.invoice_total, mf)}</dd></div>
        </dl>
        {docUrl && <p className="mt-6"><a href={docUrl} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">Open the original invoice</a></p>}
        {r.status === "posted" && s.approveDepts.some((d) => d.id === r.department_id) && <ReverseReceipt id={r.id} />}
      </div>
    );
  }

  // ---- draft review ----
  const deptIds = s.receiveDepts.map((d) => d.id);
  const [{ data: suppliers }, { data: pos }, { data: points }, candidates, { data: poLines }] = await Promise.all([
    supabase.from("suppliers").select("id, name").eq("org_id", s.org.id).eq("is_active", true).order("name"),
    supabase.from("purchase_orders").select("id, po_number, supplier_id").eq("department_id", r.department_id).in("status", ["sent", "partially_received"]),
    supabase.from("stock_overview").select("stock_point_id, item_id, department_id, location_name, department_name").in("department_id", deptIds).eq("is_active", true),
    Promise.all((lines ?? []).map(async (l) => l.match_status === "confirmed" || l.match_status === "not_stocked" ? [] :
      ((await supabase.rpc("match_candidates", { p_org: s.org.id, p_supplier: r.supplier_id, p_description: l.description, p_limit: 5 })).data ?? []) as { item_id: string; name: string; sku: string; stock_unit: string; purchase_unit: string; purchase_factor: number; similarity: number }[])),
    r.po_id ? supabase.from("purchase_order_progress").select("po_line_id, item_id, ordered_qty, outstanding_qty").eq("po_id", r.po_id) : Promise.resolve({ data: [] as { po_line_id: string; item_id: string; ordered_qty: number; outstanding_qty: number }[] }),
  ]);
  const pointsByItem: Record<string, { id: string; label: string; own: boolean }[]> = {};
  for (const p of points ?? []) {
    (pointsByItem[p.item_id] ??= []).push({ id: p.stock_point_id, label: `${p.location_name}, ${p.department_name}`, own: p.department_id === r.department_id });
  }
  for (const k in pointsByItem) pointsByItem[k].sort((a, b) => Number(b.own) - Number(a.own));
  const { data: dups } = r.supplier_id ? await supabase.rpc("find_duplicate_invoice", {
    p_org: s.org.id, p_supplier: r.supplier_id, p_invoice_number: r.invoice_number, p_invoice_date: r.invoice_date, p_total: r.invoice_total, p_exclude: r.id,
  }) : { data: [] };

  const reviewLines: ReviewLine[] = (lines ?? []).map((l, i) => {
    const it = (l as unknown as { items: ReviewLine["item"] }).items;
    const po = (poLines ?? []).find((p) => p.po_line_id === l.po_line_id || (!l.po_line_id && p.item_id === l.item_id));
    const legibility = j.documents?.extraction?.lines?.[l.line_no - 1]?.legibility ?? null;
    return {
      id: l.id, line_no: l.line_no, description: l.description, supplier_sku: l.supplier_sku,
      invoice_qty: l.invoice_qty === null ? null : Number(l.invoice_qty), invoice_unit: l.invoice_unit,
      unit_price: l.unit_price === null ? null : Number(l.unit_price), tax_rate: l.tax_rate === null ? null : Number(l.tax_rate),
      tax_amount: l.tax_amount === null ? null : Number(l.tax_amount), line_total: l.line_total === null ? null : Number(l.line_total),
      item_id: l.item_id, item: it ? { ...it, id: l.item_id! } : null, stock_point_id: l.stock_point_id,
      match_status: l.match_status, match_source: l.match_source, match_confidence: l.match_confidence === null ? null : Number(l.match_confidence),
      match_reason: l.match_reason, units_per_invoice_unit: Number(l.units_per_invoice_unit),
      received_qty: l.received_qty === null ? null : Number(l.received_qty), damaged_qty: Number(l.damaged_qty),
      is_substitution: l.is_substitution, note: l.note, legibility,
      po: po ? { ordered: Number(po.ordered_qty), outstanding: Number(po.outstanding_qty) } : null,
      candidates: candidates[i].map((c) => ({ id: c.item_id, name: c.name, sku: c.sku, stock_unit: c.stock_unit, purchase_unit: c.purchase_unit, purchase_factor: Number(c.purchase_factor) })),
    };
  });

  return (
    <Review key={reviewLines.map((l) => l.id).join()}
      receipt={{
        id: r.id, supplier_id: r.supplier_id, supplier_name_raw: r.supplier_name_raw, invoice_number: r.invoice_number, invoice_date: r.invoice_date,
        subtotal: r.subtotal === null ? null : Number(r.subtotal), tax_total: r.tax_total === null ? null : Number(r.tax_total),
        invoice_total: r.invoice_total === null ? null : Number(r.invoice_total), po_id: r.po_id, note: r.note, department: j.departments?.name ?? "",
      }}
      lines={reviewLines} suppliers={suppliers ?? []} pos={pos ?? []} pointsByItem={pointsByItem}
      doc={docUrl ? { url: docUrl, mime: j.documents!.mime_type } : null}
      readNotes={[read, ...(j.documents?.extraction?.warnings ?? []),
        j.documents?.extraction && j.documents.extraction.document_type !== "invoice" ? `This looks like a ${j.documents.extraction.document_type.replace(/_/g, " ")}, not an invoice. Check before receiving.` : undefined,
        j.documents?.extraction?.currency && j.documents.extraction.currency !== s.org.currency_code ? `The invoice is in ${j.documents.extraction.currency}; amounts are recorded as ${s.org.currency_code}.` : undefined,
      ].filter(Boolean) as string[]}
      duplicates={(dups ?? []) as { receipt_id: string; invoice_number: string; status: string; reason: string }[]}
      currency={s.org.currency_code} locale={s.org.locale} />
  );
}
