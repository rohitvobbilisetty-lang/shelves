"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

export function StockFilters({ depts }: { depts: { id: string; name: string }[] }) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const set = (k: string, v: string | null) => {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v); else p.delete(k);
    router.replace(`${path}?${p.toString()}`, { scroll: false });
  };
  useEffect(() => {
    const t = setTimeout(() => { if ((sp.get("q") ?? "") !== q) set("q", q.trim() || null); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const sel = "h-11 rounded-[10px] border border-line-2 bg-plate px-2.5 outline-none focus:border-ink";
  return (
    <div className="mb-6 flex flex-wrap gap-2">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an item or SKU" aria-label="Find an item"
        className="h-11 flex-1 min-w-[220px] rounded-[10px] border border-line-2 bg-plate px-3.5 outline-none focus:border-ink" />
      {depts.length > 1 && (
        <select aria-label="Department" className={sel} value={sp.get("dept") ?? ""} onChange={(e) => set("dept", e.target.value || null)}>
          <option value="">All departments</option>
          {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      )}
      <label className="flex items-center gap-2 h-11 px-3 rounded-[10px] border border-line-2 bg-plate cursor-pointer">
        <input type="checkbox" className="size-4 accent-[var(--color-orange)]" checked={!!sp.get("low")} onChange={(e) => set("low", e.target.checked ? "1" : null)} />
        Below minimum only
      </label>
    </div>
  );
}
