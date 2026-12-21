"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useTransition } from "react";
import { addLine, discardReceipt, postReceipt, saveHeader, saveLine, searchItems } from "../actions";
import { Button, Chip } from "@/components/ui";
import { money as fmtMoney, qty } from "@/lib/format";

type Item = { id: string; name: string; sku: string; stock_unit: string; purchase_unit: string; purchase_factor: number };
export interface ReviewLine {
  id: string; line_no: number; description: string; supplier_sku: string | null;
  invoice_qty: number | null; invoice_unit: string | null; unit_price: number | null; tax_rate: number | null; tax_amount: number | null; line_total: number | null;
  item_id: string | null; item: Item | null; stock_point_id: string | null;
  match_status: "unmatched" | "suggested" | "confirmed" | "not_stocked"; match_source: string | null; match_confidence: number | null; match_reason: string | null;
  units_per_invoice_unit: number; received_qty: number | null; damaged_qty: number; is_substitution: boolean; note: string | null;
  legibility: "clear" | "unsure" | "illegible" | null; po: { ordered: number; outstanding: number } | null; candidates: Item[];
}
interface Header {
  id: string; supplier_id: string | null; supplier_name_raw: string | null; invoice_number: string | null; invoice_date: string | null;
  subtotal: number | null; tax_total: number | null; invoice_total: number | null; po_id: string | null; note: string | null; department: string;
}
type Dup = { receipt_id: string; invoice_number: string; status: string; reason: string };

const SOURCE: Record<string, string> = { memory: "Matched from past deliveries", sku: "Matched on supplier code", similarity: "Similar name", ai: "Suggested by the invoice reader", manual: "Chosen by hand" };
const n = (v: string) => (v.trim() === "" ? null : Number(v));

export function Review({ receipt, lines: initial, suppliers, pos, pointsByItem, doc, readNotes, duplicates: initialDups, currency, locale }: {
  receipt: Header; lines: ReviewLine[]; suppliers: { id: string; name: string }[]; pos: { id: string; po_number: string; supplier_id: string }[];
  pointsByItem: Record<string, { id: string; label: string; own: boolean }[]>; doc: { url: string; mime: string } | null;
  readNotes: string[]; duplicates: Dup[]; currency: string; locale: string;
}) {
  const router = useRouter();
  const mf = { currency, locale };
  const money = (v: number | null) => fmtMoney(v, mf, { decimals: 2 });
  const [h, setH] = useState(receipt);
  const [lines, setLines] = useState(initial);
  const [dups, setDups] = useState(initialDups);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(0);
  const [posting, startPost] = useTransition();
  const [posted, setPosted] = useState(false);
  const [showDoc, setShowDoc] = useState(true);

  const done = (l: ReviewLine) => l.match_status === "not_stocked" || (l.match_status === "confirmed" && l.received_qty !== null);
  const remaining = lines.filter((l) => !done(l)).length;
  const hardDup = dups.find((d) => d.reason.startsWith("Same supplier and invoice"));
  const linesTotal = lines.reduce((a, l) => a + (l.line_total ?? 0), 0);
  const totalGap = h.invoice_total !== null && lines.some((l) => l.line_total !== null) ? Math.round((h.invoice_total - linesTotal) * 100) / 100 : null;
  const ready = remaining === 0 && !!h.supplier_id && !!h.invoice_number && !hardDup && lines.some((l) => l.match_status === "confirmed");

  async function persistHeader(next: Header) {
    setH(next); setSaving((x) => x + 1);
    const r = await saveHeader({ receipt: next.id, supplier: next.supplier_id, invoice_number: next.invoice_number, invoice_date: next.invoice_date,
      subtotal: next.subtotal ?? "", tax: next.tax_total ?? "", total: next.invoice_total ?? "", po: next.po_id, note: next.note });
    setSaving((x) => x - 1);
    if (r.error) setError(r.error); else { setError(null); setDups(r.duplicates ?? []); }
  }

  async function persistLine(l: ReviewLine, decision: "confirm" | "not_stocked" | "unmatch" | "keep", patch: Partial<ReviewLine> = {}) {
    const next = { ...l, ...patch };
    const optimistic: ReviewLine = { ...next,
      match_status: decision === "confirm" ? "confirmed" : decision === "not_stocked" ? "not_stocked" : decision === "unmatch" ? "unmatched"
        : patch.item_id && patch.item_id !== l.item_id ? "suggested" : next.match_status,
      ...(decision === "not_stocked" || decision === "unmatch" ? { item_id: null, item: null, stock_point_id: null, received_qty: decision === "not_stocked" ? null : next.received_qty } : {}) };
    setLines((ls) => ls.map((x) => (x.id === l.id ? optimistic : x)));
    setSaving((x) => x + 1);
    const r = await saveLine({ line: l.id, decision, item: next.item_id, stock_point: next.stock_point_id, units: next.units_per_invoice_unit,
      received: next.received_qty ?? "", damaged: next.damaged_qty, substitution: next.is_substitution, note: next.note,
      invoice_qty: next.invoice_qty ?? "", unit_price: next.unit_price ?? "", line_total: next.line_total ?? "" });
    setSaving((x) => x - 1);
    if (r.error) { setError(`Line ${l.line_no}: ${r.error}`); setLines((ls) => ls.map((x) => (x.id === l.id ? l : x))); }
    else setError(null);
  }

  if (posted) {
    return (
      <div className="max-w-xl py-10">
        <h1 className="t-shout text-6xl leading-none">Received.</h1>
        <p className="mt-4 text-lg text-ink-2">{lines.filter((l) => l.match_status === "confirmed").length} lines are in stock at average cost. Anything short or damaged has been flagged to managers.</p>
        <div className="mt-6 flex gap-3">
          <Button onClick={() => router.push("/receive/new")}>Receive another</Button>
          <Button tone="outline" onClick={() => router.refresh()}>See the receipt</Button>
        </div>
      </div>
    );
  }

  const field = "h-11 w-full rounded-[10px] border border-line-2 bg-white px-3 outline-none focus:border-ink";

  return (
    <div className={`pb-32 ${doc && showDoc ? "xl:grid xl:grid-cols-[minmax(0,1fr)_420px] xl:gap-8" : ""}`}>
      <div className="min-w-0">
        <Link href="/receive" className="text-ink-2 underline underline-offset-4">All deliveries</Link>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <h1 className="t-shout text-5xl leading-none">Check the delivery</h1>
          {doc && <button className="text-ink-2 underline underline-offset-4" onClick={() => setShowDoc(!showDoc)}>{showDoc ? "Hide invoice" : "Show invoice"}</button>}
        </div>
        <p className="mt-2 text-ink-2 max-w-[65ch]">For {h.department}. Match each line to an item and count what actually arrived. The invoice says what you were billed for; only what you count goes into stock.</p>

        {readNotes.length > 0 && (
          <ul className="mt-4 rounded-tile bg-hold-wash text-hold p-4 space-y-1" role="status">{readNotes.map((x, i) => <li key={i}>{x}</li>)}</ul>
        )}

        {/* header */}
        <section className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 rounded-tile border border-line-2 bg-plate p-4">
          <label className="block text-sm font-semibold">Supplier
            <select className={`${field} mt-1`} value={h.supplier_id ?? ""} onChange={(e) => persistHeader({ ...h, supplier_id: e.target.value || null, po_id: null })}>
              <option value="">Choose the supplier</option>
              {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            {h.supplier_name_raw && <span className="mt-1 block font-normal text-ink-3">Invoice says “{h.supplier_name_raw}”</span>}
          </label>
          <label className="block text-sm font-semibold">Invoice number
            <input className={`${field} mt-1 t-num`} defaultValue={h.invoice_number ?? ""} onBlur={(e) => e.target.value !== (h.invoice_number ?? "") && persistHeader({ ...h, invoice_number: e.target.value || null })} />
          </label>
          <label className="block text-sm font-semibold">Invoice date
            <input type="date" className={`${field} mt-1`} defaultValue={h.invoice_date ?? ""} onBlur={(e) => e.target.value !== (h.invoice_date ?? "") && persistHeader({ ...h, invoice_date: e.target.value || null })} />
          </label>
          <label className="block text-sm font-semibold">Tax on invoice
            <input inputMode="decimal" className={`${field} mt-1 t-num`} defaultValue={h.tax_total ?? ""} onBlur={(e) => n(e.target.value) !== h.tax_total && persistHeader({ ...h, tax_total: n(e.target.value) })} />
          </label>
          <label className="block text-sm font-semibold">Invoice total
            <input inputMode="decimal" className={`${field} mt-1 t-num`} defaultValue={h.invoice_total ?? ""} onBlur={(e) => n(e.target.value) !== h.invoice_total && persistHeader({ ...h, invoice_total: n(e.target.value) })} />
          </label>
          <label className="block text-sm font-semibold">Purchase order
            <select className={`${field} mt-1`} value={h.po_id ?? ""} onChange={(e) => persistHeader({ ...h, po_id: e.target.value || null }).then(() => router.refresh())}>
              <option value="">No order</option>
              {pos.filter((p) => !h.supplier_id || p.supplier_id === h.supplier_id).map((p) => <option key={p.id} value={p.id}>{p.po_number}</option>)}
            </select>
          </label>
        </section>

        {dups.length > 0 && (
          <div className={`mt-4 rounded-tile p-4 ${hardDup ? "bg-short-wash text-short" : "bg-hold-wash text-hold"}`} role="alert">
            {hardDup
              ? <>This invoice has already been entered ({hardDup.invoice_number}). It cannot be received twice. <Link className="font-semibold underline underline-offset-4" href={`/receive/${hardDup.receipt_id}`}>Open it</Link></>
              : <>Another invoice from this supplier has the same date and total. Check it is not the same delivery: {dups.map((d) => <Link key={d.receipt_id} className="font-semibold underline underline-offset-4 mr-2" href={`/receive/${d.receipt_id}`}>{d.invoice_number}</Link>)}</>}
          </div>
        )}
        {totalGap !== null && Math.abs(totalGap) > 1 && (
          <p className="mt-4 rounded-tile bg-hold-wash text-hold p-4">The lines add up to {money(linesTotal)} but the invoice total is {money(h.invoice_total)} ({totalGap > 0 ? "lines are short by" : "lines are over by"} {money(Math.abs(totalGap))}). A line may be missing or misread.</p>
        )}

        {/* lines */}
        <ol className="mt-6 space-y-4">
          {lines.map((l) => <LineCard key={l.id} l={l} points={l.item_id ? pointsByItem[l.item_id] ?? [] : []} pointsByItem={pointsByItem} money={money} onSave={persistLine} />)}
        </ol>
        <AddLine receiptId={h.id} onAdded={() => router.refresh()} />
      </div>

      {doc && showDoc && (
        <aside className="hidden xl:block">
          <div className="sticky top-6 h-[calc(100vh-3rem)] rounded-tile border border-line-2 bg-white overflow-hidden">
            {doc.mime === "application/pdf"
              ? <iframe src={doc.url} title="Invoice" className="h-full w-full" />
              // eslint-disable-next-line @next/next/no-img-element
              : <a href={doc.url} target="_blank" rel="noreferrer"><img src={doc.url} alt="Invoice" className="h-full w-full object-contain" /></a>}
          </div>
        </aside>
      )}

      {/* footer */}
      <div className="fixed inset-x-0 bottom-16 lg:bottom-0 lg:left-[248px] z-20 border-t border-line-2 bg-plate/95 backdrop-blur px-5 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold">{lines.length === 0 ? "Add the lines from the invoice" : remaining === 0 ? "Every line checked" : `${remaining} of ${lines.length} line${lines.length === 1 ? "" : "s"} still to check`}</span>
          {!h.supplier_id && <span className="text-hold">Choose the supplier</span>}
          {!h.invoice_number && <span className="text-hold">Enter the invoice number</span>}
          <span className="text-sm text-ink-3" aria-live="polite">{saving ? "Saving…" : "Saved"}</span>
          {error && <span className="text-short basis-full" role="alert">{error}</span>}
          <div className="ml-auto flex gap-2">
            <Button tone="quiet" size="sm" onClick={() => { if (confirm("Discard this draft? The invoice file is kept.")) void discardReceipt(h.id); }}>Discard</Button>
            <Button disabled={!ready || posting || saving > 0} onClick={() => startPost(async () => {
              const r = await postReceipt(h.id);
              if (r.error) setError(r.error); else setPosted(true);
            })}>{posting ? "Receiving…" : "Receive into stock"}</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function LineCard({ l, points, money, onSave }: {
  l: ReviewLine; points: { id: string; label: string; own: boolean }[]; pointsByItem: Record<string, { id: string; label: string; own: boolean }[]>;
  money: (v: number | null) => string; onSave: (l: ReviewLine, d: "confirm" | "not_stocked" | "unmatch" | "keep", p?: Partial<ReviewLine>) => Promise<void>;
}) {
  const [choosing, setChoosing] = useState(l.match_status === "unmatched");
  const [correcting, setCorrecting] = useState(false);
  const unit = l.item?.stock_unit ?? "";
  const expected = l.invoice_qty !== null ? Math.round(l.invoice_qty * l.units_per_invoice_unit * 10000) / 10000 : null;
  const arithmetic = l.invoice_qty !== null && l.unit_price !== null && l.line_total !== null
    ? Math.abs(l.invoice_qty * l.unit_price + (l.tax_amount ?? 0) - l.line_total) > Math.max(1, l.line_total * 0.01) : false;
  const done = l.match_status === "not_stocked" || (l.match_status === "confirmed" && l.received_qty !== null);
  const short = l.received_qty !== null && expected !== null && l.received_qty < expected;
  const over = l.received_qty !== null && expected !== null && l.received_qty > expected;
  const field = "h-11 w-full rounded-[10px] border border-line-2 bg-white px-3 outline-none focus:border-ink t-num";

  return (
    <li className={`rounded-tile border bg-plate p-4 sm:p-5 ${done ? "border-line" : "border-ink"}`}>
      {/* what the paper says */}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-ink-3 t-num text-sm">{l.line_no}</span>
        <span className="font-semibold text-lg">{l.description}</span>
        {l.legibility && l.legibility !== "clear" && <Chip tone="hold">{l.legibility === "illegible" ? "Could not be read" : "Hard to read, check against the paper"}</Chip>}
        {done && <Chip tone="ok">Checked</Chip>}
      </div>
      {!correcting ? (
        <p className="mt-1 text-ink-2 t-num">
          {l.invoice_qty !== null ? `${qty(l.invoice_qty)} ${l.invoice_unit ?? ""}` : "No quantity"} {l.unit_price !== null && <>at {money(l.unit_price)}</>}
          {l.tax_rate !== null && <>, tax {l.tax_rate}%</>} {l.line_total !== null && <>= <span className="text-ink font-semibold">{money(l.line_total)}</span></>}
          <button className="ml-3 text-sm underline underline-offset-4" onClick={() => setCorrecting(true)}>Correct</button>
          {arithmetic && <span className="block text-hold text-sm">Quantity × price does not equal the line total. Check the paper.</span>}
        </p>
      ) : (
        <div className="mt-2 grid grid-cols-3 gap-2 max-w-lg">
          <label className="text-sm">Quantity billed<input className={field} inputMode="decimal" defaultValue={l.invoice_qty ?? ""} id={`q-${l.id}`} /></label>
          <label className="text-sm">Price each<input className={field} inputMode="decimal" defaultValue={l.unit_price ?? ""} id={`p-${l.id}`} /></label>
          <label className="text-sm">Line total<input className={field} inputMode="decimal" defaultValue={l.line_total ?? ""} id={`t-${l.id}`} /></label>
          <div className="col-span-3 flex gap-2">
            <Button size="sm" tone="ink" onClick={() => {
              const v = (k: string) => n((document.getElementById(`${k}-${l.id}`) as HTMLInputElement).value);
              void onSave(l, "keep", { invoice_qty: v("q"), unit_price: v("p"), line_total: v("t") }); setCorrecting(false);
            }}>Save correction</Button>
            <Button size="sm" tone="quiet" onClick={() => setCorrecting(false)}>Cancel</Button>
          </div>
        </div>
      )}

      {/* the match */}
      <div className="mt-4 border-t border-line pt-4">
        {l.match_status === "not_stocked" ? (
          <p className="text-ink-2">Not a stocked item (delivery charge, one-off purchase). It is kept on the invoice but adds nothing to stock. <button className="underline underline-offset-4" onClick={() => { setChoosing(true); void onSave(l, "unmatch"); }}>Undo</button></p>
        ) : l.item && !choosing ? (
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <span className="t-label text-ink-3 block">Receive as</span>
              <span className="font-semibold text-lg">{l.item.name}</span> <span className="text-ink-3 text-sm">{l.item.sku}</span>
              {l.match_status === "suggested" && (
                <span className="block text-sm text-ink-2">{SOURCE[l.match_source ?? ""] ?? "Suggested"}{l.match_confidence !== null && l.match_source !== "manual" ? `, ${l.match_confidence >= 0.9 ? "high" : l.match_confidence >= 0.7 ? "fair" : "low"} confidence` : ""}{l.match_reason ? `. ${l.match_reason}` : ""}</span>
              )}
            </div>
            <div className="ml-auto flex gap-2">
              {l.match_status === "suggested" && <Button size="sm" tone="ink" onClick={() => onSave(l, "confirm")}>Yes, that’s it</Button>}
              <Button size="sm" tone="outline" onClick={() => setChoosing(true)}>{l.match_status === "suggested" ? "No, choose another" : "Change"}</Button>
            </div>
          </div>
        ) : (
          <ItemChooser l={l} onPick={(it) => { setChoosing(false); void onSave(l, "confirm", { item_id: it.id, item: it, stock_point_id: null, units_per_invoice_unit: guessUnits(it, l.invoice_unit) }); }}
            onNotStocked={() => { setChoosing(false); void onSave(l, "not_stocked"); }} onCancel={l.item ? () => setChoosing(false) : undefined} />
        )}
      </div>

      {/* what arrived */}
      {l.item && !choosing && l.match_status !== "not_stocked" && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
          <label className="text-sm font-semibold">1 {l.invoice_unit || "billed unit"} holds
            <span className="flex items-center gap-2"><input className={field} inputMode="decimal" defaultValue={l.units_per_invoice_unit}
              onBlur={(e) => { const v = n(e.target.value); if (v && v > 0 && v !== l.units_per_invoice_unit) void onSave(l, "keep", { units_per_invoice_unit: v }); }} /><span className="font-normal">{unit}</span></span>
          </label>
          <label className="text-sm font-semibold">Arrived ({unit})
            <input className={`${field} ${short ? "border-short" : over ? "border-surplus" : ""}`} inputMode="decimal" key={`r-${l.received_qty}`} defaultValue={l.received_qty ?? ""} placeholder="Count it"
              onBlur={(e) => { const v = n(e.target.value); if (v !== l.received_qty) void onSave(l, "keep", { received_qty: v }); }} />
          </label>
          <label className="text-sm font-semibold">Damaged or rejected ({unit})
            <input className={field} inputMode="decimal" defaultValue={l.damaged_qty || ""} placeholder="0"
              onBlur={(e) => { const v = n(e.target.value) ?? 0; if (v !== l.damaged_qty) void onSave(l, "keep", { damaged_qty: v }); }} />
          </label>
          <div className="text-sm">
            {expected !== null && l.received_qty === null && (
              <Button size="sm" tone="outline" onClick={() => onSave(l, "keep", { received_qty: expected })}>All {qty(expected, unit)} arrived</Button>
            )}
            {short && <span className="text-short font-semibold">{qty(expected! - l.received_qty!, unit)} short of the invoice</span>}
            {over && <span className="text-surplus font-semibold">{qty(l.received_qty! - expected!, unit)} more than invoiced</span>}
          </div>
          {points.length > 1 && (
            <label className="text-sm font-semibold sm:col-span-2">Put away in
              <select className={field} value={l.stock_point_id ?? ""} onChange={(e) => onSave(l, "keep", { stock_point_id: e.target.value })}>
                {points.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
          )}
          {points.length === 0 && <p className="text-hold sm:col-span-4">No location in your departments stocks {l.item.name}. Ask a manager to add it, or mark the line as not stocked.</p>}
          {l.po && <p className="text-ink-2 sm:col-span-2 text-[15px]">Ordered {qty(l.po.ordered, unit)}, {qty(l.po.outstanding, unit)} still outstanding before this delivery.</p>}
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="size-4 accent-[var(--color-orange)]" checked={l.is_substitution} onChange={(e) => onSave(l, "keep", { is_substitution: e.target.checked })} />
            The supplier sent a substitute for what was ordered
          </label>
          <input className="h-11 rounded-[10px] border border-line-2 bg-white px-3 outline-none focus:border-ink sm:col-span-2 lg:col-span-4" defaultValue={l.note ?? ""}
            placeholder={short || Number(l.damaged_qty) ? "What happened? (for the supplier claim)" : "Note (optional)"}
            onBlur={(e) => { if ((e.target.value || null) !== l.note) void onSave(l, "keep", { note: e.target.value || null }); }} aria-label="Line note" />
          {l.match_status === "suggested" && <p className="text-hold text-sm sm:col-span-4">Confirm the item above before this line can be received.</p>}
        </div>
      )}
    </li>
  );
}

function guessUnits(it: Item, invoiceUnit: string | null) {
  const u = (invoiceUnit ?? "").toLowerCase().trim();
  if (u && (u === it.stock_unit.toLowerCase() || u === it.stock_unit.toLowerCase().replace(/s$/, ""))) return 1;
  return Number(it.purchase_factor);
}

function ItemChooser({ l, onPick, onNotStocked, onCancel }: { l: ReviewLine; onPick: (it: Item) => void; onNotStocked: () => void; onCancel?: () => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Item[] | null>(null);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  const list = useMemo(() => results ?? l.candidates, [results, l.candidates]);
  return (
    <div>
      <span className="t-label text-ink-3 block">Which item is this?</span>
      <input type="search" value={q} placeholder="Search the catalogue" aria-label="Search items"
        className="mt-1 h-11 w-full max-w-md rounded-[10px] border border-line-2 bg-white px-3 outline-none focus:border-ink"
        onChange={(e) => {
          const v = e.target.value; setQ(v);
          if (t.current) clearTimeout(t.current);
          t.current = setTimeout(async () => setResults(v.trim().length >= 2 ? (await searchItems(v)).map((x) => ({ ...x, purchase_factor: Number(x.purchase_factor) })) : null), 250);
        }} />
      {!results && l.candidates.length > 0 && <p className="mt-2 text-sm text-ink-3">Closest in your catalogue</p>}
      <ul className="mt-2 flex flex-wrap gap-2">
        {list.map((c) => (
          <li key={c.id}><button onClick={() => onPick(c)} className="rounded-full border border-line-2 bg-white px-3 py-1.5 hover:border-ink text-left">
            {c.name} <span className="text-ink-3 text-sm">{c.stock_unit}</span></button></li>
        ))}
        {results && results.length === 0 && <li className="text-ink-3">Nothing called that. New items are added by a manager in Settings.</li>}
      </ul>
      <div className="mt-3 flex gap-4 text-sm">
        <button className="underline underline-offset-4" onClick={onNotStocked}>Not a stocked item</button>
        {onCancel && <button className="underline underline-offset-4" onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  );
}

function AddLine({ receiptId, onAdded }: { receiptId: string; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState("");
  const [pending, start] = useTransition();
  if (!open) return <button className="mt-4 font-semibold underline underline-offset-4" onClick={() => setOpen(true)}>Add a line the invoice has</button>;
  return (
    <form className="mt-4 flex gap-2 max-w-xl" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await addLine(receiptId, v); if (!r.error) { setV(""); setOpen(false); onAdded(); } }); }}>
      <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="As printed, e.g. Amul Taaza 1L x 12"
        className="h-11 flex-1 rounded-[10px] border border-line-2 bg-white px-3 outline-none focus:border-ink" aria-label="Line description" />
      <Button disabled={pending || v.trim().length < 2}>Add</Button>
    </form>
  );
}
