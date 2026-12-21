"use client";
import { useActionState, useState } from "react";
import { signIn, signUp } from "./actions";
import { Button, Field } from "@/components/ui";

const DEMO = [
  ["owner@kaapi.example", "Meera, owner"],
  ["manager@kaapi.example", "Arjun, outlet manager"],
  ["barista@kaapi.example", "Priya, barista"],
  ["chef@kaapi.example", "Ravi, head chef"],
  ["floor@kaapi.example", "Sana, floor"],
] as const;

export function LoginForm({ next, initialMode }: { next: string; initialMode: "signin" | "signup" }) {
  const [mode, setMode] = useState(initialMode);
  const [state, action, pending] = useActionState(mode === "signin" ? signIn : signUp, null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  return (
    <div className="w-full max-w-sm">
      <h1 className="t-title text-4xl">{mode === "signin" ? "Sign in" : "Create your account"}</h1>
      <form action={action} className="mt-8 space-y-4">
        <input type="hidden" name="next" value={next} />
        {mode === "signup" && <Field label="Your name" name="name" autoComplete="name" required />}
        <Field label="Email" name="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <Field label="Password" name="password" type="password" autoComplete={mode === "signin" ? "current-password" : "new-password"} required
          value={password} onChange={(e) => setPassword(e.target.value)} />
        {state?.error && <p role="alert" className="text-short font-medium">{state.error}</p>}
        <Button type="submit" size="lg" className="w-full" disabled={pending}>
          {pending ? "One moment…" : mode === "signin" ? "Sign in" : "Create account"}
        </Button>
      </form>
      <button type="button" className="mt-4 text-ink-2 underline underline-offset-4" onClick={() => setMode(mode === "signin" ? "signup" : "signin")}>
        {mode === "signin" ? "New business? Create an account" : "Already have an account? Sign in"}
      </button>

      {mode === "signin" && (
        <div className="mt-12 border-t border-line pt-6">
          <p className="t-label text-ink-3">Demo café: Kaapi House, Bengaluru</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {DEMO.map(([e, label]) => (
              <button key={e} type="button" onClick={() => { setEmail(e); setPassword("shelves-demo"); }}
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
