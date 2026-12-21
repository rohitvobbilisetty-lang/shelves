"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reverseReceipt } from "../actions";
import { Button } from "@/components/ui";

export function ReverseReceipt({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  if (!open) return <Button tone="outline" size="sm" className="mt-8" onClick={() => setOpen(true)}>Reverse this delivery</Button>;
  return (
    <div className="mt-8 rounded-tile border border-line-2 bg-plate p-4 max-w-xl">
      <p className="font-semibold">Reverse the whole delivery</p>
      <p className="text-ink-2 text-[15px]">Every stock line it added is taken back out with a matching entry. Nothing is deleted.</p>
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Why? For example: entered against the wrong outlet"
        className="mt-3 w-full rounded-[10px] border border-line-2 bg-white p-3 outline-none focus:border-ink" aria-label="Reason for reversing" />
      {error && <p className="mt-2 text-short" role="alert">{error}</p>}
      <div className="mt-3 flex gap-2">
        <Button tone="danger" disabled={pending} onClick={() => start(async () => { const r = await reverseReceipt(id, reason); if (r.error) setError(r.error); else router.refresh(); })}>{pending ? "Reversing…" : "Reverse delivery"}</Button>
        <Button tone="quiet" onClick={() => setOpen(false)}>Keep it</Button>
      </div>
    </div>
  );
}
