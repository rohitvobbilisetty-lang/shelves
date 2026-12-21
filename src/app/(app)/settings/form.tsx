"use client";
import { startTransition, useActionState, useEffect, useRef } from "react";
import type { FormState } from "./actions";
import { Button } from "@/components/ui";

/** A settings form: posts to a server action, shows its message, clears itself after an add. */
export function ActionForm({ action, submit, children, reset = true, className = "" }: {
  action: (s: FormState, f: FormData) => Promise<FormState>; submit: string; children: React.ReactNode; reset?: boolean; className?: string;
}) {
  const [state, run, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok && reset) ref.current?.reset(); }, [state, reset]);
  return (
    <form ref={ref} className={className}
      // submit by hand: a plain form action would clear what was typed even when saving fails
      onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter); startTransition(() => run(data)); }}>
      {children}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button disabled={pending}>{pending ? "Saving…" : submit}</Button>
        {state?.ok && <span className="text-ok font-semibold" role="status">{state.ok}</span>}
        {state?.error && <span className="text-short" role="alert">{state.error}</span>}
      </div>
    </form>
  );
}

export const field = "mt-1 h-11 w-full rounded-[10px] border border-line-2 bg-white px-3 outline-none focus:border-ink font-normal";
