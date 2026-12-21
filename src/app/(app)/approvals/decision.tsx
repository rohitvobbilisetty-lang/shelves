"use client";
import { startTransition, useActionState, useState } from "react";
import { decideIncident } from "./actions";
import { Button } from "@/components/ui";

export function DecisionForm({ id }: { id: string }) {
  const [state, action, pending] = useActionState(decideIncident, null);
  const [rejecting, setRejecting] = useState(false);
  return (
    <form onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter); startTransition(() => action(data)); }} className="mt-4 border-t border-line pt-4">
      <input type="hidden" name="id" value={id} />
      <label className="block">
        <span className="t-label text-ink-2">{rejecting ? "Why are you rejecting it? (required)" : "Note (optional)"}</span>
        <input name="note" required={rejecting} className="mt-1.5 h-11 w-full rounded-[10px] border border-line-2 bg-white px-3 outline-none focus:border-ink" />
      </label>
      {state?.error && <p role="alert" className="mt-2 text-short font-medium">{state.error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button name="decision" value="approve" tone="ink" disabled={pending} onClick={() => setRejecting(false)}>Approve and update stock</Button>
        <Button name="decision" value="reject" tone="outline" disabled={pending} onClick={() => setRejecting(true)}>Reject</Button>
      </div>
    </form>
  );
}
