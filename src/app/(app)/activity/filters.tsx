"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

const CATS = [
  ["count", "Counts"], ["incident", "Incidents"], ["approval", "Approvals"], ["receiving", "Deliveries"], ["purchasing", "Orders"],
  ["adjustment", "Adjustments"], ["transfer", "Transfers"], ["asset", "Equipment"], ["supplier", "Suppliers & prices"], ["catalogue", "Catalogue"],
] as const;

export function Filters({ outlets, depts, people, item }: {
  outlets: { id: string; name: string }[]; depts: { id: string; name: string; outlet_id: string }[];
  people: { id: string; name: string }[]; item: { id: string; name: string } | null;
}) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const set = (k: string, v: string | null) => {
    const p = new URLSearchParams(sp.toString());
    p.delete("page"); p.delete("event");
    if (v) p.set(k, v); else p.delete(k);
    router.replace(`${path}?${p.toString()}`, { scroll: false });
  };
  useEffect(() => {
    const t = setTimeout(() => { if ((sp.get("q") ?? "") !== q) set("q", q.trim() || null); }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const outlet = sp.get("outlet");
  const sel = "h-10 rounded-[10px] border border-line-2 bg-plate px-2.5 text-[15px] outline-none focus:border-ink";
  const active = ["outlet", "dept", "actor", "cat", "sev", "status", "item", "from", "to", "q"].some((k) => sp.get(k));

  return (
    <div className="mb-2 space-y-3">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search activity: milk, breakage, invoice number…"
        className="h-12 w-full rounded-[12px] border border-line-2 bg-plate px-4 outline-none focus:border-ink" aria-label="Search activity" />
      <div className="flex flex-wrap gap-2">
        <div className="flex rounded-full bg-steel-2 p-1 text-sm font-semibold">
          {[["", "Everything"], ["attention", "Needs attention"]].map(([v, l]) => (
            <button key={v} onClick={() => set("sev", v || null)} className={`rounded-full px-3 h-8 ${(sp.get("sev") ?? "") === v ? "bg-white" : "text-ink-2"}`}>{l}</button>
          ))}
        </div>
        {outlets.length > 1 && (
          <select aria-label="Outlet" className={sel} value={outlet ?? ""} onChange={(e) => { set("outlet", e.target.value || null); }}>
            <option value="">All outlets</option>
            {outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
        <select aria-label="Department" className={sel} value={sp.get("dept") ?? ""} onChange={(e) => set("dept", e.target.value || null)}>
          <option value="">All departments</option>
          {depts.filter((d) => !outlet || d.outlet_id === outlet).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
        <select aria-label="Type" className={sel} value={sp.get("cat") ?? ""} onChange={(e) => set("cat", e.target.value || null)}>
          <option value="">All types</option>
          {CATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select aria-label="Person" className={sel} value={sp.get("actor") ?? ""} onChange={(e) => set("actor", e.target.value || null)}>
          <option value="">Anyone</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select aria-label="Approval status" className={sel} value={sp.get("status") ?? ""} onChange={(e) => set("status", e.target.value || null)}>
          <option value="">Any status</option>
          <option value="pending_approval">Waiting for approval</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="partially_received">Partly received</option>
        </select>
        <label className="flex items-center gap-1.5 text-sm text-ink-2">From
          <input type="date" className={sel} value={sp.get("from") ?? ""} onChange={(e) => set("from", e.target.value || null)} />
        </label>
        <label className="flex items-center gap-1.5 text-sm text-ink-2">to
          <input type="date" className={sel} value={sp.get("to") ?? ""} onChange={(e) => set("to", e.target.value || null)} />
        </label>
        {item && <button onClick={() => set("item", null)} className="h-10 rounded-full bg-ink text-steel px-3 text-sm font-semibold">{item.name} ×</button>}
        {active && <button onClick={() => { setQ(""); router.replace(path, { scroll: false }); }} className="h-10 px-2 text-sm underline underline-offset-4 text-ink-2">Clear filters</button>}
      </div>
    </div>
  );
}
