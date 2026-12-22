"use client";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";

export type Handover = { name: string; login: string; password: string };
type State = { error?: string; ok?: string; handover?: Handover } | null;

/** A login and its one-time password, shown once, to read out or copy into a message. */
export function HandoverCard({ h }: { h: Handover }) {
  const [copied, setCopied] = useState(false);
  const text = `SHELVES login for ${h.name}\nLogin ID: ${h.login}\nPassword: ${h.password}\nYou'll choose your own password the first time you sign in.`;
  return (
    <div className="mt-4 rounded-tile border-2 border-ink bg-white p-5" role="status">
      <p className="font-semibold">Give these to {h.name}</p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-lg">
        <dt className="text-ink-2">Login ID</dt><dd className="font-semibold break-all">{h.login}</dd>
        <dt className="text-ink-2">Password</dt><dd className="font-semibold t-num tracking-wide">{h.password}</dd>
      </dl>
      <p className="mt-3 text-sm text-ink-2">This password is shown only now. It works once: they choose their own when they first sign in.</p>
      <Button type="button" tone="ink" className="mt-4" onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); }
      }}>{copied ? "Copied" : "Copy login and password"}</Button>
    </div>
  );
}

/** A form for a server action that may hand back a new login. Keeps what was typed if it fails. */
export function HandoverForm({ action, submit, children, className = "", confirm, tone }: {
  action: (s: State, f: FormData) => Promise<State>; submit: string; children?: React.ReactNode; className?: string; confirm?: string;
  tone?: "primary" | "outline" | "ink";
}) {
  const [state, run, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok) ref.current?.reset(); }, [state]);
  return (
    <div>
      <form ref={ref} className={className}
        onSubmit={(e) => {
          e.preventDefault();
          if (confirm && !window.confirm(confirm)) return;
          const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
          startTransition(() => run(data));
        }}>
        {children}
        <div className="mt-4 flex flex-wrap items-center gap-3 sm:col-span-full">
          <Button tone={tone} disabled={pending}>{pending ? "Working…" : submit}</Button>
          {state?.ok && !state.handover && <span className="text-ok font-semibold" role="status">{state.ok}</span>}
          {state?.error && <span className="text-short" role="alert">{state.error}</span>}
        </div>
      </form>
      {state?.handover && <HandoverCard h={state.handover} />}
    </div>
  );
}
