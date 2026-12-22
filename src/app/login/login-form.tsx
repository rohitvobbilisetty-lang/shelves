"use client";
import { useActionState, useState } from "react";
import { signIn } from "./actions";
import { Button, Field } from "@/components/ui";

const DEMO = [
  ["owner@kaapi.example", "Meera, owner"],
  ["manager@kaapi.example", "Arjun, outlet manager"],
  ["barista@kaapi.example", "Priya, barista"],
  ["chef@kaapi.example", "Ravi, head chef"],
  ["floor@kaapi.example", "Sana, floor"],
  ["admin@shelves.example", "SHELVES admin"],
] as const;

export function LoginForm({ next, demo }: { next: string; demo: boolean }) {
  const [state, action, pending] = useActionState(signIn, null);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");

  return (
    <div className="w-full max-w-sm">
      <h1 className="t-title text-4xl">Sign in</h1>
      <form action={action} className="mt-8 space-y-4">
        <input type="hidden" name="next" value={next} />
        <Field label="Login ID" name="login" autoComplete="username" autoCapitalize="none" spellCheck={false} required
          value={login} onChange={(e) => setLogin(e.target.value)} />
        <Field label="Password" name="password" type="password" autoComplete="current-password" required
          value={password} onChange={(e) => setPassword(e.target.value)} />
        {state?.error && <p role="alert" className="text-short font-medium">{state.error}</p>}
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {pending ? "One moment…" : "Sign in"}
        </Button>
      </form>
      <p className="mt-6 text-ink-2">Your login comes from your manager. Forgotten your password? Ask them to reset it.</p>

      {demo && (
        <div className="mt-12 border-t border-line pt-6">
          <p className="t-label text-ink-3">Demo café: Kaapi House, Bengaluru</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {DEMO.map(([e, label]) => (
              <button key={e} type="button" onClick={() => { setLogin(e); setPassword("shelves-demo"); }}
                className="rounded-full border border-line-2 px-3 py-1.5 text-sm hover:bg-steel-2">
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
