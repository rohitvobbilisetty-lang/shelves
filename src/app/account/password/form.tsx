"use client";
import { startTransition, useActionState } from "react";
import { changePassword } from "./actions";
import { Button, Field } from "@/components/ui";

export function PasswordForm() {
  const [state, action, pending] = useActionState(changePassword, null);
  return (
    <form className="mt-8 space-y-4"
      onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); startTransition(() => action(data)); }}>
      <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={10} required hint="At least 10 characters." />
      <Field label="Type it again" name="again" type="password" autoComplete="new-password" minLength={10} required />
      {state?.error && <p role="alert" className="text-short font-medium">{state.error}</p>}
      <Button type="submit" size="lg" className="w-full" disabled={pending}>{pending ? "Saving…" : "Save password"}</Button>
    </form>
  );
}
