"use client";
import { useTransition } from "react";
import { reverseMovement } from "@/app/(app)/activity/actions";

export function ReverseButton({ movementId }: { movementId: string }) {
  const [pending, start] = useTransition();
  return (
    <button disabled={pending} className="text-sm text-ink-2 underline underline-offset-2 disabled:opacity-50"
      onClick={() => {
        const reason = prompt("Reverse this stock change? A correcting entry will be added to the ledger. Reason:");
        if (reason && reason.trim()) start(async () => { const r = await reverseMovement(movementId, reason); if (r?.error) alert(r.error); });
      }}>
      {pending ? "Reversing…" : "Reverse"}
    </button>
  );
}
