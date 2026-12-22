"use client";
import Link from "next/link";
import { startTransition, useActionState, useRef, useEffect } from "react";
import { createCafe } from "./actions";
import { HandoverCard } from "@/components/handover";
import { Button } from "@/components/ui";

const SUGGESTED = ["Coffee", "Kitchen", "Bar", "Floor", "Housekeeping", "Bakery", "Stores"];
const field = "mt-1 h-12 w-full rounded-[10px] border border-line-2 bg-white px-3 outline-none focus:border-ink font-normal";

export function CafeForm({ currencies, timezones }: { currencies: { code: string; label: string }[]; timezones: readonly (readonly [string, string])[] }) {
  const [state, action, pending] = useActionState(createCafe, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok) ref.current?.reset(); }, [state]);
  return (
    <div>
      <form ref={ref} className="grid gap-5 sm:grid-cols-2"
        onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); startTransition(() => action(data)); }}>
        <label className="block font-semibold">Business name<input name="name" required className={field} placeholder="e.g. Kaapi House" /></label>
        <label className="block font-semibold">First outlet<input name="outlet" required className={field} placeholder="e.g. Indiranagar" /></label>
        <label className="block font-semibold">Currency
          <select name="currency" defaultValue="INR" className={field}>{currencies.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select>
        </label>
        <label className="block font-semibold">Time zone
          <select name="timezone" defaultValue="Asia/Kolkata" className={field}>{timezones.map(([z, n]) => <option key={z} value={z}>{n}</option>)}</select>
        </label>
        <fieldset className="sm:col-span-2">
          <legend className="font-semibold">Departments that keep stock</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {SUGGESTED.map((d, i) => (
              <label key={d} className="cursor-pointer">
                <input type="checkbox" name="departments" value={d} defaultChecked={i < 2} className="peer sr-only" />
                <span className="inline-block rounded-full border border-line-2 px-4 py-2 peer-checked:bg-ink peer-checked:text-steel peer-checked:border-ink peer-focus-visible:outline-2 peer-focus-visible:outline-orange">{d}</span>
              </label>
            ))}
          </div>
          <input name="other" className={`${field} mt-3`} placeholder="Others, separated by commas" aria-label="Other departments" />
        </fieldset>
        <label className="block font-semibold">Owner&apos;s name<input name="owner_name" required className={field} placeholder="e.g. Meera Rao" /></label>
        <label className="block font-semibold">Owner&apos;s login ID
          <input name="owner_login" required className={field} autoCapitalize="none" spellCheck={false} placeholder="e.g. meera.kaapi, or an email" />
        </label>
        <label className="block font-semibold">Licensed until
          <input name="until" type="date" className={field} />
          <span className="block text-sm font-normal text-ink-3">Leave empty for no end date. The café locks the day after.</span>
        </label>
        <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
          <Button size="lg" disabled={pending}>{pending ? "Setting up…" : "Create café and owner login"}</Button>
          {state?.error && <span className="text-short" role="alert">{state.error}</span>}
        </div>
      </form>
      {state?.handover && (
        <div>
          <HandoverCard h={state.handover} />
          {state.orgId && <Link href={`/admin/${state.orgId}`} className="mt-3 inline-block underline underline-offset-4">Open {state.ok?.replace(/ is set up\.$/, "")}</Link>}
        </div>
      )}
    </div>
  );
}
