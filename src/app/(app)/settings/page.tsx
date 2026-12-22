import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession, ROLE_LABEL } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { CURRENCIES } from "@/lib/format";
import { Chip, PageHead } from "@/components/ui";
import { HandoverForm } from "@/components/handover";
import { displayLogin } from "@/lib/login-id";
import { ActionForm, field } from "./form";
import { addDepartment, addItem, addLocation, addOutlet, addPerson, addSupplier, removePerson, resetPersonPassword, saveBusiness, saveRule } from "./actions";

export const metadata = { title: "Settings" };
const TABS = [["business", "Business"], ["structure", "Outlets and departments"], ["people", "People"], ["catalogue", "Items and suppliers"], ["alerts", "Alerts"]] as const;
const KIND: Record<string, string> = { storage_room: "Storeroom", shelf: "Shelf", refrigerator: "Fridge", freezer: "Freezer", bar: "Bar", counter: "Counter", kitchen: "Kitchen", central_store: "Central store", cabinet: "Cabinet", other: "Other" };
const EVENT_TYPES: [string, string][] = [["", "Any event"], ["approval.requested", "Approval requested"], ["incident.reported", "Damage or wastage reported"], ["count.discrepancy", "Count discrepancies"], ["count.submitted", "Count submitted"], ["receiving.mismatch", "Delivery mismatch"], ["receiving.posted", "Delivery received"], ["supplier.price_changed", "Supplier price change"], ["adjustment.reversed", "Reversals"]];
const SEVERITY: Record<string, string> = { info: "everything", notice: "notices and up", warning: "warnings and up", critical: "critical only" };

export default async function Settings({ searchParams }: { searchParams: Promise<{ tab?: string; welcome?: string }> }) {
  const s = await requireSession();
  if (!s.isManagement) redirect("/");
  const { tab = "business", welcome } = await searchParams;
  const supabase = await supabaseServer();
  const label = "block text-sm font-semibold";

  return (
    <div className="max-w-4xl">
      <PageHead title="Settings" sub={welcome ? "Your business is set up. Add the items you keep and where they live, then invite your team." : `How ${s.org.name} works in SHELVES.`} />
      <nav className="mb-8 flex flex-wrap gap-1 border-b border-line" aria-label="Settings sections">
        {TABS.map(([k, l]) => <Link key={k} href={`/settings?tab=${k}`} aria-current={tab === k ? "page" : undefined}
          className={`px-3 h-11 grid place-items-center font-semibold -mb-px border-b-2 ${tab === k ? "border-orange text-ink" : "border-transparent text-ink-2 hover:text-ink"}`}>{l}</Link>)}
      </nav>

      {tab === "business" && (
        <ActionForm action={saveBusiness} submit="Save changes" reset={false} className="grid gap-5 sm:grid-cols-2">
          <label className={`${label} sm:col-span-2`}>Business name<input name="name" defaultValue={s.org.name} className={field} required /></label>
          <label className={label}>Currency
            <select name="currency" defaultValue={s.org.currency_code} className={field}>{CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label} ({c.code})</option>)}</select>
            <span className="mt-1 block font-normal text-ink-3">Changes how amounts are shown. Recorded values are not converted.</span>
          </label>
          <label className={label}>Approval needed for losses from<input name="threshold" inputMode="decimal" defaultValue={s.org.incident_approval_threshold} className={field} />
            <span className="mt-1 block font-normal text-ink-3">Damage or wastage worth this much or more waits for a manager. Missing stock and sensitive items always do.</span></label>
          <label className={label}>Flag count differences over (%)<input name="variance_pct" inputMode="decimal" defaultValue={s.org.count_variance_pct} className={field} /></label>
          <label className={label}>…or worth more than<input name="variance_value" inputMode="decimal" defaultValue={s.org.count_variance_value} className={field} />
            <span className="mt-1 block font-normal text-ink-3">Normal usage since the last count is allowed for before anything is flagged.</span></label>
          <label className={label}>A department is overdue for a count after (days)<input name="overdue_days" inputMode="numeric" defaultValue={s.org.count_overdue_days} className={field} /></label>
        </ActionForm>
      )}

      {tab === "structure" && <Structure orgId={s.org.id} />}
      {tab === "people" && <People orgId={s.org.id} isOwner={s.isOwner} me={s.userId} />}
      {tab === "catalogue" && <Catalogue orgId={s.org.id} />}
      {tab === "alerts" && <Alerts orgId={s.org.id} />}
    </div>
  );

  async function Structure({ orgId }: { orgId: string }) {
    const [{ data: os }, { data: ds }, { data: ls }] = await Promise.all([
      supabase.from("outlets").select("id, name").eq("org_id", orgId).order("name"),
      supabase.from("departments").select("id, name, outlet_id").eq("org_id", orgId),
      supabase.from("locations").select("id, name, kind, department_id").eq("org_id", orgId).eq("is_active", true).order("sort_order").order("name"),
    ]);
    type O = { id: string; name: string; departments: { id: string; name: string; locations: { id: string; name: string; kind: string }[] }[] };
    const outlets: O[] = (os ?? []).map((o) => ({ ...o, departments: (ds ?? []).filter((d) => d.outlet_id === o.id)
      .map((d) => ({ id: d.id, name: d.name, locations: (ls ?? []).filter((l) => l.department_id === d.id) })) }));
    return (
      <div className="space-y-10">
        {outlets.map((o) => (
          <section key={o.id}>
            <h2 className="t-title text-2xl border-b-2 border-ink pb-1">{o.name}</h2>
            <ul className="divide-y divide-line">
              {o.departments.sort((a, b) => a.name.localeCompare(b.name)).map((d) => (
                <li key={d.id} className="py-4 grid gap-3 sm:grid-cols-[12rem_1fr]">
                  <span className="font-semibold">{d.name}</span>
                  <div>
                    <ul className="flex flex-wrap gap-2">{d.locations.map((l) => <li key={l.id}><Chip>{l.name}</Chip></li>)}</ul>
                    <details className="mt-2"><summary className="cursor-pointer text-sm underline underline-offset-4 text-ink-2">Add a location</summary>
                      <ActionForm action={addLocation} submit="Add location" className="mt-2 grid gap-3 sm:grid-cols-2">
                        <input type="hidden" name="department" value={d.id} />
                        <label className={label}>Name<input name="name" required className={field} placeholder="e.g. Walk-in chiller" /></label>
                        <label className={label}>Kind<select name="kind" className={field} defaultValue="shelf">{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                      </ActionForm>
                    </details>
                  </div>
                </li>
              ))}
            </ul>
            <details className="mt-2"><summary className="cursor-pointer font-semibold underline underline-offset-4">Add a department to {o.name}</summary>
              <ActionForm action={addDepartment} submit="Add department" className="mt-3 grid gap-3 sm:grid-cols-2">
                <input type="hidden" name="outlet" value={o.id} />
                <label className={label}>Department<input name="name" required className={field} placeholder="e.g. Bar" /></label>
                <label className={label}>Its first location<input name="location" className={field} placeholder="e.g. Back bar" /></label>
              </ActionForm>
            </details>
          </section>
        ))}
        <section className="rounded-tile border border-line-2 bg-plate p-5">
          <h2 className="t-title text-xl">Open another outlet</h2>
          <ActionForm action={addOutlet} submit="Add outlet" className="mt-2"><label className={label}>Outlet name<input name="name" required className={field} placeholder="e.g. Koramangala" /></label></ActionForm>
        </section>
      </div>
    );
  }

  async function People({ orgId, isOwner, me }: { orgId: string; isOwner: boolean; me: string }) {
    const [{ data: members }, { data: depts }] = await Promise.all([
      supabase.from("memberships").select("id, user_id, role, can_receive, can_approve, outlet_id, department_id, is_active, profiles!membership_profile(full_name, email), outlets(name), departments(name)").eq("org_id", orgId).order("role"),
      supabase.from("departments").select("id, name, outlet_id, outlets(name)").eq("org_id", orgId).order("name"),
    ]);
    type M = { id: string; user_id: string; role: keyof typeof ROLE_LABEL; can_receive: boolean; can_approve: boolean; is_active: boolean; profiles: { full_name: string; email: string } | null; outlets: { name: string } | null; departments: { name: string } | null };
    return (
      <div className="space-y-10">
        <table className="w-full text-left text-[15px]">
          <thead className="t-label text-ink-3"><tr className="border-b border-line"><th className="py-2 font-semibold">Person</th><th className="py-2 font-semibold">Role</th><th className="py-2 font-semibold">Covers</th><th className="py-2 font-semibold hidden sm:table-cell">Can also</th><th className="py-2"><span className="sr-only">Login</span></th></tr></thead>
          <tbody className="divide-y divide-line">
            {((members ?? []) as unknown as M[]).filter((m) => m.is_active).map((m) => (
              <tr key={m.id} className="align-top">
                <td className="py-2.5"><span className="font-semibold">{m.profiles?.full_name}</span><span className="block text-sm text-ink-3">{displayLogin(m.profiles?.email)}</span></td>
                <td className="py-2.5">{ROLE_LABEL[m.role]}</td>
                <td className="py-2.5 text-ink-2">{m.departments?.name ?? m.outlets?.name ?? "Every outlet"}</td>
                <td className="py-2.5 text-ink-2 hidden sm:table-cell">{[m.can_receive && "Receive deliveries", m.can_approve && "Approve losses"].filter(Boolean).join(", ") || "—"}</td>
                <td className="py-2.5 text-right">
                  {m.user_id !== me && (isOwner || m.role !== "owner") && (
                    <details className="inline-block text-left">
                      <summary className="cursor-pointer text-sm underline underline-offset-4 text-ink-2">Login</summary>
                      <div className="mt-2 w-64 space-y-2">
                        <HandoverForm action={resetPersonPassword} submit="Reset password" tone="outline" confirm={`Make a new password for ${m.profiles?.full_name}? Their current one stops working.`}>
                          <input type="hidden" name="user" value={m.user_id} />
                        </HandoverForm>
                        <HandoverForm action={removePerson} submit="Remove access" tone="outline" confirm={`Remove ${m.profiles?.full_name} from this business? They won't be able to sign in to it. Their past counts and reports stay.`}>
                          <input type="hidden" name="user" value={m.user_id} />
                        </HandoverForm>
                      </div>
                    </details>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <section className="rounded-tile border border-line-2 bg-plate p-5">
          <h2 className="t-title text-xl">Add someone</h2>
          <p className="text-ink-2 text-[15px]">Make them a login here. You get a one-time password to give them; they choose their own when they first sign in. No email needed.</p>
          <HandoverForm action={addPerson} submit="Create login" className="mt-3 grid gap-4 sm:grid-cols-3">
            <label className={label}>Name<input name="name" required className={field} placeholder="e.g. Priya Nair" /></label>
            <label className={label}>Login ID<input name="login" required autoCapitalize="none" spellCheck={false} className={field} placeholder="e.g. priya.kaapi" /></label>
            <label className={label}>Role<select name="role" className={field} defaultValue="staff">
              {(Object.keys(ROLE_LABEL) as (keyof typeof ROLE_LABEL)[]).filter((r) => isOwner || r !== "owner").map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select></label>
            <label className={`${label} sm:col-span-2`}>Looks after<select name="scope" className={field}>
              {(depts ?? []).map((d) => <option key={d.id} value={`dept:${d.id}`}>{d.name}, {(d as unknown as { outlets: { name: string } }).outlets.name}</option>)}
              {[...new Map((depts ?? []).map((d) => [d.outlet_id, (d as unknown as { outlets: { name: string } }).outlets.name])).entries()].map(([id, n]) => <option key={id} value={`outlet:${id}`}>All of {n}</option>)}
              <option value="org:">Everything</option>
            </select></label>
            <div className="space-y-2 pt-6">
              <label className="flex items-center gap-2"><input type="checkbox" name="receive" className="size-4 accent-[var(--color-orange)]" /> Can receive deliveries</label>
              <label className="flex items-center gap-2"><input type="checkbox" name="approve" className="size-4 accent-[var(--color-orange)]" /> Can approve losses</label>
            </div>
          </HandoverForm>
        </section>
      </div>
    );
  }

  async function Catalogue({ orgId }: { orgId: string }) {
    const [{ data: cats }, { data: sups }, { data: locs }, { count }] = await Promise.all([
      supabase.from("categories").select("id, name, parent_id").eq("org_id", orgId).order("name"),
      supabase.from("suppliers").select("id, name, tax_id, aliases").eq("org_id", orgId).order("name"),
      supabase.from("locations").select("id, name, department_id, outlet_id").eq("org_id", orgId).eq("is_active", true).order("name"),
      supabase.from("items").select("id", { count: "exact", head: true }).eq("org_id", orgId),
    ]);
    const [{ data: dn }, { data: on }] = await Promise.all([
      supabase.from("departments").select("id, name").eq("org_id", orgId), supabase.from("outlets").select("id, name").eq("org_id", orgId)]);
    const dName = new Map((dn ?? []).map((d) => [d.id, d.name])), oName = new Map((on ?? []).map((o) => [o.id, o.name]));
    return (
      <div className="space-y-10">
        <section className="rounded-tile border border-line-2 bg-plate p-5">
          <h2 className="t-title text-xl">Add an item</h2>
          <p className="text-ink-2 text-[15px]">{count ?? 0} items so far. Count in the unit people actually count (bottle, kg, piece); buy in the supplier’s pack.</p>
          <ActionForm action={addItem} submit="Add item" className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className={`${label} lg:col-span-2`}>Name<input name="name" required className={field} placeholder="e.g. Oat milk, barista edition" /></label>
            <label className={label}>Code<input name="sku" required className={field} placeholder="e.g. COF-021" /></label>
            <label className={label}>Category<select name="category" required className={field}>{(cats ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className={label}>Counted in<input name="stock_unit" required className={field} placeholder="L" /></label>
            <label className={label}>Bought by the<input name="purchase_unit" required className={field} placeholder="crate (12 × 1 L)" /></label>
            <label className={label}>Counting units per pack<input name="purchase_factor" required inputMode="decimal" className={field} placeholder="12" /></label>
            <label className={label}>Price per pack<input name="price" inputMode="decimal" className={field} /></label>
            <label className={label}>Usual supplier<select name="supplier" className={field} defaultValue=""><option value="">None</option>{(sups ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <label className={`${label} lg:col-span-2`}>Kept in<select name="location" required className={field}>
              {(locs ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}, {dName.get(l.department_id)}{(on ?? []).length > 1 ? `, ${oName.get(l.outlet_id)}` : ""}</option>)}
            </select></label>
            <label className={label}>Reorder below<input name="min" inputMode="decimal" className={field} /></label>
            <label className={label}>Fill up to<input name="par" inputMode="decimal" className={field} /></label>
            <label className="flex items-center gap-2 self-end h-11"><input type="checkbox" name="approval" className="size-4 accent-[var(--color-orange)]" /> Every loss needs approval</label>
            <label className="flex items-center gap-2 self-end h-11"><input type="checkbox" name="expiry" className="size-4 accent-[var(--color-orange)]" /> Tracks expiry</label>
          </ActionForm>
        </section>
        <section>
          <h2 className="t-title text-2xl">Suppliers</h2>
          <ul className="mt-2 divide-y divide-line border-y border-line">
            {(sups ?? []).map((x) => <li key={x.id} className="py-2.5"><span className="font-semibold">{x.name}</span>{x.tax_id && <span className="text-ink-3 text-sm"> GSTIN {x.tax_id}</span>}
              {x.aliases.length > 0 && <span className="block text-sm text-ink-3">Also appears as {x.aliases.map((a: string) => `“${a}”`).join(", ")}</span>}</li>)}
          </ul>
          <ActionForm action={addSupplier} submit="Add supplier" className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className={label}>Name<input name="name" required className={field} /></label>
            <label className={label}>GSTIN or tax number<input name="tax_id" className={field} /></label>
            <label className={label}>Phone<input name="phone" className={field} /></label>
            <label className={label}>Email<input name="email" type="email" className={field} /></label>
          </ActionForm>
        </section>
      </div>
    );
  }

  async function Alerts({ orgId }: { orgId: string }) {
    const { data: rules } = await supabase.from("notification_rules").select("*").eq("org_id", orgId).order("created_at");
    const RuleForm = ({ r }: { r?: { id: string; event_type: string | null; min_severity: string; notify_roles: string[]; is_enabled: boolean } }) => (
      <ActionForm action={saveRule} submit={r ? "Save rule" : "Add rule"} reset={!r} className="grid gap-4 sm:grid-cols-2">
        <input type="hidden" name="id" value={r?.id ?? ""} />
        <label className={label}>When<select name="event_type" defaultValue={r?.event_type ?? ""} className={field}>{EVENT_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label className={label}>Severity<select name="min_severity" defaultValue={r?.min_severity ?? "warning"} className={field}>{Object.entries(SEVERITY).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <fieldset className="sm:col-span-2"><legend className="text-sm font-semibold">Alert, within the areas they look after</legend>
          <div className="mt-1 flex flex-wrap gap-x-5 gap-y-2">{(Object.keys(ROLE_LABEL) as (keyof typeof ROLE_LABEL)[]).map((role) => (
            <label key={role} className="flex items-center gap-2"><input type="checkbox" name={`role_${role}`} defaultChecked={r ? r.notify_roles.includes(role) : role !== "staff"} className="size-4 accent-[var(--color-orange)]" />{ROLE_LABEL[role]}</label>
          ))}</div>
        </fieldset>
        <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={r ? r.is_enabled : true} className="size-4 accent-[var(--color-orange)]" /> On</label>
      </ActionForm>
    );
    return (
      <div className="space-y-6">
        <p className="text-ink-2 max-w-[65ch]">Everything is always in Activity. These rules decide what also lands in someone’s Alerts. People are only alerted about outlets and departments they look after.</p>
        {(rules ?? []).map((r) => <section key={r.id} className="rounded-tile border border-line-2 bg-plate p-5"><RuleForm r={r} /></section>)}
        <section className="rounded-tile border border-dashed border-line-2 p-5"><h2 className="t-title text-xl mb-3">New rule</h2><RuleForm /></section>
      </div>
    );
  }
}
