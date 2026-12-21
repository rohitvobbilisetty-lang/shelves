"use client";
import Link from "next/link";
import { startTransition, useActionState } from "react";
import { createOrganisation } from "./actions";
import { Button } from "@/components/ui";

const SUGGESTED = ["Coffee", "Kitchen", "Bar", "Floor", "Housekeeping", "Bakery", "Stores"];

export function OnboardingForm({ currencies, hasOrg }: { currencies: { code: string; label: string }[]; hasOrg: boolean }) {
  const [state, action, pending] = useActionState(createOrganisation, null);
  const field = "mt-1 h-12 w-full rounded-[10px] border border-line-2 bg-plate px-3 outline-none focus:border-ink";
  return (
    <form onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter); startTransition(() => action(data)); }} className="mt-10 space-y-6">
      <label className="block font-semibold">Business name
        <input name="name" required className={field} placeholder="e.g. Kaapi House" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block font-semibold">First outlet
          <input name="outlet" required className={field} placeholder="e.g. Indiranagar" />
        </label>
        <label className="block font-semibold">Currency
          <select name="currency" defaultValue="INR" className={field}>
            {currencies.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
          </select>
        </label>
      </div>
      <fieldset>
        <legend className="font-semibold">Departments that keep stock</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {SUGGESTED.map((d, i) => (
            <label key={d} className="cursor-pointer">
              <input type="checkbox" name="departments" value={d} defaultChecked={i < 4} className="peer sr-only" />
              <span className="inline-block rounded-full border border-line-2 px-4 py-2 peer-checked:bg-ink peer-checked:text-steel peer-checked:border-ink peer-focus-visible:outline-2 peer-focus-visible:outline-orange">{d}</span>
            </label>
          ))}
        </div>
        <input name="other" className={`${field} mt-3`} placeholder="Others, separated by commas" aria-label="Other departments" />
      </fieldset>
      {state?.error && <p className="text-short" role="alert">{state.error}</p>}
      <div className="flex items-center gap-4">
        <Button size="lg" disabled={pending}>{pending ? "Setting up…" : "Create business"}</Button>
        {hasOrg && <Link href="/" className="underline underline-offset-4 text-ink-2">Back to my business</Link>}
      </div>
    </form>
  );
}
