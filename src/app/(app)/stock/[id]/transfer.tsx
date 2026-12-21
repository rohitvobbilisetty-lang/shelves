"use client";
import { startTransition, useActionState, useState } from "react";
import { transferStock } from "../actions";
import { Button } from "@/components/ui";

export function TransferForm({ from, to, unit }: { from: { id: string; label: string; qty: number; location_id: string }[]; to: { id: string; label: string }[]; unit: string }) {
  const [open, setOpen] = useState(false);
  const [src, setSrc] = useState(from[0].id);
  const [ref] = useState(() => crypto.randomUUID());
  const [state, action, pending] = useActionState(transferStock, null);
  const source = from.find((f) => f.id === src)!;
  const sel = "h-11 w-full rounded-[10px] border border-line-2 bg-plate px-2.5 outline-none focus:border-ink";
  if (!open) return <Button tone="outline" size="sm" className="mt-3" onClick={() => setOpen(true)}>Move stock to another location</Button>;
  if (state?.ok) return <p className="mt-3 text-ok font-semibold" role="status">Moved. Both locations are updated in the ledger.</p>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter); startTransition(() => action(data)); }} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_8rem_auto] items-end rounded-tile border border-line-2 bg-plate p-4">
      <input type="hidden" name="client_ref" value={ref} />
      <label className="text-sm font-semibold">From
        <select name="from" className={sel} value={src} onChange={(e) => setSrc(e.target.value)}>{from.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select>
      </label>
      <label className="text-sm font-semibold">To
        <select name="to" className={sel} required defaultValue="">
          <option value="" disabled>Choose</option>
          {to.filter((t) => t.id !== source.location_id).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </label>
      <label className="text-sm font-semibold">Quantity ({unit})
        <input name="qty" type="number" inputMode="decimal" step="any" min="0" max={source.qty} required className={sel} />
      </label>
      <Button disabled={pending}>{pending ? "Moving…" : "Move stock"}</Button>
      <input name="note" placeholder="Note (optional)" className={`${sel} sm:col-span-3`} />
      {state?.error && <p className="sm:col-span-4 text-short" role="alert">{state.error}</p>}
    </form>
  );
}
