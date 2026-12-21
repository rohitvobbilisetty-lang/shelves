import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import type { Session } from "@/lib/session";
import { dateTime, money, MOVEMENT_LABEL, qty, reasonLabel, signedQty } from "@/lib/format";
import { Chip } from "./ui";
import { severityBar } from "./activity-list";
import { ReverseButton } from "./reverse-button";

const STATUS: Record<string, string> = {
  pending_approval: "Waiting for approval", approved: "Approved", rejected: "Rejected", posted: "Posted", reversed: "Reversed",
  in_progress: "Count in progress", submitted: "Count submitted", cancelled: "Cancelled", draft: "Draft", review: "Being checked",
  partially_received: "Partly received", received: "Fully received", open: "Open", closed: "Closed", sent: "Sent",
};
const SEV: Record<string, string> = { info: "Routine", notice: "Notice", warning: "Warning", critical: "Needs attention" };

/** Everything behind one activity event: the record, its items, photos, ledger lines, approvals and corrections. */
export async function EventDetail({ id, s }: { id: string; s: Session }) {
  const supabase = await supabaseServer();
  const mf = { currency: s.org.currency_code, locale: s.org.locale };
  const { data: e, error: err } = await supabase.from("activity_feed").select("*").eq("id", id).maybeSingle();
  if (err) throw new Error(err.message);
  if (!e) return <p className="text-ink-3">This event does not exist or you do not have access to it.</p>;

  const subjectFilter = e.subject_id ? `subject_id.eq.${e.subject_id}` : `id.eq.${e.id}`;
  const [items, movements, related, incident, receipt, count] = await Promise.all([
    e.item_ids?.length ? supabase.from("items").select("id, name, sku, stock_unit").in("id", e.item_ids).then((r) => r.data ?? []) : [],
    (async () => {
      let q = supabase.from("stock_movements").select("id, movement_type, qty, entered_qty, entered_unit, unit_cost, total_value, qty_before, qty_after, created_at, reverses_movement_id, item_id, items(name, stock_unit), locations!stock_movements_location_id_fkey(name)").order("created_at");
      if (e.subject_type === "movement" || (!e.subject_id && e.movement_id)) q = q.or(`id.eq.${e.movement_id},reverses_movement_id.eq.${e.movement_id}`);
      else if (e.subject_type === "transfer") q = q.eq("transfer_group_id", e.subject_id);
      else if (e.subject_id && ["incident", "receipt", "count_session"].includes(e.subject_type)) q = q.eq("source_id", e.subject_id);
      else if (e.movement_id) q = q.eq("id", e.movement_id);
      else return [];
      const { data } = await q.limit(200);
      return data ?? [];
    })(),
    supabase.from("activity_feed").select("id, title, occurred_at, actor_name, severity, event_type, corrects_event_id")
      .or(`${subjectFilter},corrects_event_id.eq.${e.id}${e.corrects_event_id ? `,id.eq.${e.corrects_event_id}` : ""}`).neq("id", e.id).order("occurred_at"),
    e.subject_type === "incident" ? supabase.from("incidents").select("*, reporter:profiles!incident_reporter_profile(full_name), decider:profiles!incident_decider_profile(full_name)").eq("id", e.subject_id).maybeSingle().then((r) => r.data) : null,
    e.subject_type === "receipt" ? supabase.from("receipts").select("*, suppliers(name), receipt_lines(*)").eq("id", e.subject_id).maybeSingle().then((r) => r.data) : null,
    e.subject_type === "count_session" ? supabase.from("count_sessions").select("*").eq("id", e.subject_id).maybeSingle().then((r) => r.data) : null,
  ]);

  let photos: string[] = [];
  if (incident?.photo_paths?.length) {
    const { data } = await supabase.storage.from("incident-photos").createSignedUrls(incident.photo_paths, 3600);
    photos = (data ?? []).map((x) => x.signedUrl).filter(Boolean) as string[];
  }
  let invoiceUrl: string | null = null;
  if (e.document_id) {
    const { data: doc } = await supabase.from("documents").select("storage_path").eq("id", e.document_id).maybeSingle();
    if (doc) invoiceUrl = (await supabase.storage.from("invoices").createSignedUrl(doc.storage_path, 3600)).data?.signedUrl ?? null;
  }
  const reversed = new Set(movements.filter((m) => m.reverses_movement_id).map((m) => m.reverses_movement_id));
  // Deliveries are reversed as a whole from the receipt, so the receipt and the ledger never disagree.
  const canReverse = s.approveDepts.some((d) => d.id === e.department_id) && e.subject_type !== "receipt";
  const meta = e.metadata as Record<string, unknown>;

  return (
    <article>
      <div className="flex items-start gap-3">
        <span className={`mt-2 w-1.5 self-stretch rounded-full ${severityBar(e.severity)}`} aria-hidden />
        <div className="flex-1">
          <h2 className="t-title text-3xl">{e.title}</h2>
          {e.description && <p className="mt-2 text-ink-2 text-lg">{e.description}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Chip tone={e.severity === "critical" ? "short" : e.severity === "warning" ? "live" : "neutral"}>{SEV[e.severity]}</Chip>
            {e.current_status && STATUS[e.current_status] && <Chip tone={e.current_status === "pending_approval" ? "hold" : e.current_status === "rejected" ? "short" : "neutral"}>{STATUS[e.current_status]}</Chip>}
          </div>
        </div>
      </div>

      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-y border-line py-5 text-[15px]">
        <div><dt className="t-label text-ink-3">When</dt><dd className="mt-0.5">{dateTime(e.occurred_at, s.org.timezone)}</dd></div>
        <div><dt className="t-label text-ink-3">Who</dt><dd className="mt-0.5">{e.actor_name ?? "System"}</dd></div>
        <div><dt className="t-label text-ink-3">Where</dt><dd className="mt-0.5">{[e.department_name, e.outlet_name].filter(Boolean).join(", ") || "Whole organisation"}</dd></div>
        {typeof meta.value !== "undefined" && <div><dt className="t-label text-ink-3">Value</dt><dd className="mt-0.5 t-num">{money(Math.abs(Number(meta.value)), mf)}</dd></div>}
      </dl>

      {photos.length > 0 && (
        <section className="mt-6">
          <h3 className="t-title text-xl">Photos</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {photos.map((u) => (
              <a key={u} href={u} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={u} alt="Incident photo" className="h-36 w-36 object-cover rounded-[10px] border border-line" />
              </a>
            ))}
          </div>
        </section>
      )}
      {invoiceUrl && <p className="mt-6"><a href={invoiceUrl} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">Open original invoice</a></p>}

      {incident && (
        <section className="mt-6">
          <h3 className="t-title text-xl">Report</h3>
          <p className="mt-1">{reasonLabel(incident.reason)}, {qty(incident.entered_qty, incident.entered_unit)} reported by {incident.reporter?.full_name}.</p>
          {incident.description && <p className="mt-1 text-ink-2">“{incident.description}”</p>}
          {incident.decided_at && <p className="mt-1 text-ink-2">{incident.status === "approved" ? "Approved" : "Rejected"} by {incident.decider?.full_name} on {dateTime(incident.decided_at, s.org.timezone)}{incident.decision_note ? `: “${incident.decision_note}”` : ""}</p>}
          {incident.status === "pending_approval" && <p className="mt-1"><Link href="/approvals" className="font-semibold underline underline-offset-4">Waiting for approval</Link></p>}
        </section>
      )}

      {receipt && (
        <section className="mt-6">
          <h3 className="t-title text-xl">Invoice {receipt.invoice_number}</h3>
          <p className="text-ink-2">{receipt.suppliers?.name}, {receipt.invoice_date}, total {money(receipt.invoice_total, mf)}</p>
          <table className="mt-3 w-full text-left text-[15px]">
            <thead className="t-label text-ink-3"><tr className="border-b border-line"><th className="py-1.5 font-semibold">On invoice</th><th className="py-1.5 font-semibold text-right">Invoiced</th><th className="py-1.5 font-semibold text-right">Arrived</th><th className="py-1.5 font-semibold text-right">Damaged</th></tr></thead>
            <tbody className="divide-y divide-line">
              {(receipt.receipt_lines as { id: string; description: string; invoice_qty: number; invoice_unit: string; units_per_invoice_unit: number; received_qty: number; damaged_qty: number; note: string | null; match_status: string }[])
                .sort((a, b) => a.description.localeCompare(b.description)).map((l) => {
                  const inv = Number(l.invoice_qty) * Number(l.units_per_invoice_unit);
                  return (
                    <tr key={l.id}>
                      <td className="py-2">{l.description}{l.note && <span className="block text-sm text-ink-3">{l.note}</span>}{l.match_status === "not_stocked" && <span className="block text-sm text-ink-3">Not stocked</span>}</td>
                      <td className="py-2 text-right t-num">{qty(inv)}</td>
                      <td className={`py-2 text-right t-num ${Number(l.received_qty) < inv ? "text-short" : Number(l.received_qty) > inv ? "text-surplus" : ""}`}>{qty(l.received_qty)}</td>
                      <td className={`py-2 text-right t-num ${Number(l.damaged_qty) ? "text-short" : "text-ink-3"}`}>{Number(l.damaged_qty) ? qty(l.damaged_qty) : "—"}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
          <p className="mt-2"><Link href={`/receive/${receipt.id}`} className="font-semibold underline underline-offset-4">Open receipt</Link></p>
        </section>
      )}

      {count && <p className="mt-6"><Link href={`/count/${count.id}`} className="font-semibold underline underline-offset-4">Open the count sheet</Link></p>}

      {items.length > 0 && (
        <section className="mt-6">
          <h3 className="t-title text-xl">Items</h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {items.map((i) => <li key={i.id}><Link href={`/stock/${i.id}`} className="inline-block rounded-full border border-line-2 px-3 py-1 hover:bg-white">{i.name}</Link></li>)}
          </ul>
        </section>
      )}

      {movements.length > 0 && (
        <section className="mt-6">
          <h3 className="t-title text-xl">Stock ledger</h3>
          <div className="overflow-x-auto">
            <table className="mt-2 w-full min-w-[520px] text-left text-[15px]">
              <thead className="t-label text-ink-3"><tr className="border-b border-line"><th className="py-1.5 font-semibold">Item</th><th className="py-1.5 font-semibold">Type</th><th className="py-1.5 font-semibold text-right">Change</th><th className="py-1.5 font-semibold text-right">Before → after</th><th className="py-1.5 font-semibold text-right">Value</th><th /></tr></thead>
              <tbody className="divide-y divide-line">
                {(movements as unknown as { id: string; movement_type: string; qty: number; qty_before: number; qty_after: number; total_value: number; reverses_movement_id: string | null; items: { name: string; stock_unit: string } }[]).map((m) => (
                  <tr key={m.id}>
                    <td className="py-2">{m.items.name}</td>
                    <td className="py-2 text-ink-2">{MOVEMENT_LABEL[m.movement_type]}{m.reverses_movement_id && " (reversal)"}</td>
                    <td className={`py-2 text-right t-num ${Number(m.qty) < 0 ? "text-short" : "text-surplus"}`}>{signedQty(m.qty, m.items.stock_unit)}</td>
                    <td className="py-2 text-right t-num text-ink-2">{qty(m.qty_before)} → {qty(m.qty_after)}</td>
                    <td className="py-2 text-right t-num">{money(m.total_value, mf, { sign: true })}</td>
                    <td className="py-2 pl-3 text-right">
                      {canReverse && !m.reverses_movement_id && !reversed.has(m.id) && <ReverseButton movementId={m.id} />}
                      {reversed.has(m.id) && <Chip>Reversed</Chip>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {related.data && related.data.length > 0 && (
        <section className="mt-6">
          <h3 className="t-title text-xl">Related events</h3>
          <ol className="mt-2 divide-y divide-line border-y border-line">
            {related.data.map((r) => (
              <li key={r.id}>
                <Link href={`/activity/${r.id}`} className="flex items-baseline justify-between gap-3 py-2.5 hover:underline">
                  <span>{/\.(reversed|corrected)$/.test(r.event_type) ? "Correction: " : ""}{r.title}</span>
                  <span className="text-sm text-ink-3 whitespace-nowrap">{r.actor_name}, {dateTime(r.occurred_at, s.org.timezone)}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}
    </article>
  );
}
