"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { ago, money, qty, signedQty, type MoneyFormat } from "@/lib/format";
import { Button, Chip } from "@/components/ui";
import { discardCount, submitCount } from "../actions";

export type SheetRow = {
  stock_point_id: string; item_id: string; sku: string; item_name: string; category_name: string; category_kind: string;
  location_id: string; location_name: string; location_sort: number; stock_unit: string; allow_decimal: boolean; track_condition: boolean;
  photo_path: string | null; book_qty: number; last_counted_at: string | null; last_count_qty: number | null;
  counted_qty: number | null; damaged_qty: number | null; expected_qty: number | null; variance_qty: number | null; variance_value: number | null;
  is_flagged: boolean | null; note: string | null; counted_by_name: string | null; counted_at: string | null;
  expected_usage: number | null; usage_per_day: number | null;
};

type Edit = { text: string; note: string; damaged: string; state: "dirty" | "saving" | "saved" | "error"; error?: string };
type Session = { id: string; status: string; department: string; outlet: string; startedBy: string; startedAt: string; submittedAt: string | null; canDiscard: boolean };

const parse = (t: string): number | null => {
  const s = t.trim().replace(",", ".");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};
const fmtInput = (n: number | null) => (n === null || n === undefined ? "" : String(Number(n)));

export function CountSheet({ session, initialRows, mf, me }: { session: Session; initialRows: SheetRow[]; mf: MoneyFormat; me: string }) {
  const [rows, setRows] = useState(initialRows);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [filter, setFilter] = useState<"todo" | "all" | "check">("all");
  const [search, setSearch] = useState("");
  const [review, setReview] = useState(false);
  const [openNote, setOpenNote] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const editsRef = useRef(edits);
  // timers read the latest edits through this ref; keep it in step after each render
  useEffect(() => { editsRef.current = edits; }, [edits]);
  const readonly = session.status !== "in_progress";
  const storeKey = `shelves:count:${session.id}`;
  const sb = supabaseBrowser();

  // ---- persistence ---------------------------------------------------------
  const save = useCallback(async (sp: string) => {
    const e = editsRef.current[sp];
    if (!e) return;
    const v = parse(e.text);
    const d = parse(e.damaged);
    if (Number.isNaN(v) || Number.isNaN(d)) {
      setEdits((x) => ({ ...x, [sp]: { ...e, state: "error", error: "Enter a number" } }));
      return;
    }
    setEdits((x) => ({ ...x, [sp]: { ...x[sp], state: "saving", error: undefined } }));
    const { data, error } = await sb.rpc("save_count_line", {
      p_session: session.id, p_stock_point: sp, p_qty: v, p_note: e.note || null, p_damaged: d,
    });
    if (error) {
      const offline = !navigator.onLine || /fetch|network/i.test(error.message);
      setEdits((x) => ({ ...x, [sp]: { ...x[sp], state: "error", error: offline ? "Not saved yet. Will retry." : error.message } }));
      return;
    }
    const r = (data as Array<Partial<SheetRow>>)[0];
    setRows((rs) => rs.map((row) => row.stock_point_id === sp ? {
      ...row, counted_qty: r.counted_qty ?? null, expected_qty: r.expected_qty ?? null, variance_qty: r.variance_qty ?? null,
      variance_value: r.variance_value ?? null, is_flagged: r.is_flagged ?? false, counted_at: r.counted_at ?? null,
      expected_usage: r.expected_usage ?? null, note: e.note || null, damaged_qty: d, counted_by_name: v === null ? null : me,
    } : row));
    setEdits((x) => {
      const cur = x[sp];
      // keep typing that happened during the save
      if (cur && (cur.text !== e.text || cur.note !== e.note || cur.damaged !== e.damaged)) return x;
      const { [sp]: _, ...rest } = x;
      return rest;
    });
  }, [sb, session.id, me]);

  const schedule = (sp: string, delay = 600) => {
    clearTimeout(timers.current[sp]);
    timers.current[sp] = setTimeout(() => save(sp), delay);
  };

  const change = (row: SheetRow, patch: Partial<Pick<Edit, "text" | "note" | "damaged">>) => {
    setEdits((x) => {
      const base = x[row.stock_point_id] ?? { text: fmtInput(row.counted_qty), note: row.note ?? "", damaged: fmtInput(row.damaged_qty), state: "dirty" as const };
      return { ...x, [row.stock_point_id]: { ...base, ...patch, state: "dirty" } };
    });
    schedule(row.stock_point_id);
  };

  // local backup so nothing typed is lost if the tab closes or the network drops
  useEffect(() => {
    const pending = Object.fromEntries(Object.entries(edits).filter(([, e]) => e.state !== "saved"));
    if (Object.keys(pending).length) localStorage.setItem(storeKey, JSON.stringify(pending));
    else localStorage.removeItem(storeKey);
  }, [edits, storeKey]);
  useEffect(() => {
    if (readonly) return;
    const raw = localStorage.getItem(storeKey);
    if (raw) {
      try {
        const restored = JSON.parse(raw) as Record<string, Edit>;
        // unsaved counts live in localStorage, which only exists after mount
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setEdits((x) => ({ ...restored, ...x }));
        Object.keys(restored).forEach((sp) => schedule(sp, 300));
      } catch { localStorage.removeItem(storeKey); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // retry failed saves; reflect connectivity
  useEffect(() => {
    if (readonly) return;
    const up = () => { setOnline(true); Object.entries(editsRef.current).forEach(([sp, e]) => e.state === "error" && save(sp)); };
    const down = () => setOnline(false);
    window.addEventListener("online", up); window.addEventListener("offline", down);
    const t = setInterval(() => Object.entries(editsRef.current).forEach(([sp, e]) => e.state === "error" && navigator.onLine && save(sp)), 10000);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); clearInterval(t); };
  }, [readonly, save]);

  // other people counting the same department: merge their entries
  useEffect(() => {
    if (readonly) return;
    const t = setInterval(async () => {
      if (document.hidden) return;
      const { data } = await sb.rpc("count_sheet", { p_session: session.id });
      if (!data) return;
      const fresh = new Map((data as SheetRow[]).map((r) => [r.stock_point_id, r]));
      setRows((rs) => rs.map((r) => (editsRef.current[r.stock_point_id] ? r : fresh.get(r.stock_point_id) ?? r)));
    }, 15000);
    return () => clearInterval(t);
  }, [readonly, sb, session.id]);

  // ---- derived -------------------------------------------------------------
  const valueOf = (r: SheetRow) => {
    const e = edits[r.stock_point_id];
    return e ? parse(e.text) : r.counted_qty === null ? null : Number(r.counted_qty);
  };
  const counted = rows.filter((r) => { const v = valueOf(r); return v !== null && !Number.isNaN(v); });
  const flagged = rows.filter((r) => r.is_flagged && valueOf(r) !== null);
  const pendingSaves = Object.values(edits).filter((e) => e.state !== "saved").length;
  const errors = Object.values(edits).filter((e) => e.state === "error").length;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (q && !(`${r.item_name} ${r.sku} ${r.category_name}`.toLowerCase().includes(q))) return false;
      const v = edits[r.stock_point_id] ? parse(edits[r.stock_point_id].text) : r.counted_qty;
      if (filter === "todo") return v === null;
      if (filter === "check") return !!r.is_flagged && v !== null;
      return true;
    });
  }, [rows, edits, filter, search]);

  const groups = useMemo(() => {
    const m = new Map<string, { name: string; rows: SheetRow[] }>();
    for (const r of visible) {
      if (!m.has(r.location_id)) m.set(r.location_id, { name: r.location_name, rows: [] });
      m.get(r.location_id)!.rows.push(r);
    }
    return [...m.values()];
  }, [visible]);

  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const order = visible.map((r) => r.stock_point_id);
  const focusNext = (sp: string) => {
    const i = order.indexOf(sp);
    const next = order[i + 1];
    if (next) inputs.current[next]?.focus();
    else inputs.current[sp]?.blur();
  };

  if (review || readonly) {
    return <Review session={session} rows={rows} edits={edits} mf={mf} readonly={readonly} onBack={() => setReview(false)}
      pending={pendingSaves} onNote={(r, note) => change(r, { note })} />;
  }

  const pct = rows.length ? Math.round((counted.length / rows.length) * 100) : 0;

  return (
    <div className="pb-24">
      <header className="sticky top-14 lg:top-0 z-20 -mx-4 sm:-mx-6 lg:-mx-10 px-4 sm:px-6 lg:px-10 pt-3 pb-3 bg-steel/95 backdrop-blur border-b border-line">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-ink-3 text-sm">{session.outlet}</p>
            <h1 className="t-shout text-4xl sm:text-5xl">{session.department} count</h1>
          </div>
          <SaveState pending={pendingSaves} errors={errors} online={online} />
        </div>
        <div className="mt-3" aria-label={`${counted.length} of ${rows.length} counted`}>
          <div className="h-2 rounded-full bg-steel-2 overflow-hidden">
            <div className="h-full bg-orange transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1.5 text-sm text-ink-2"><b className="t-num text-ink">{counted.length}</b> of {rows.length} counted. Blank items are left as they are.</p>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find an item"
            className="h-10 flex-1 min-w-[160px] rounded-[10px] border border-line-2 bg-plate px-3 outline-none focus:border-ink" aria-label="Find an item" />
          <div className="flex rounded-full bg-steel-2 p-1 text-sm font-semibold" role="tablist">
            {([["all", `All`], ["todo", `To count ${rows.length - counted.length}`], ["check", `Check ${flagged.length}`]] as const).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}
                className={`rounded-full px-3 h-8 ${filter === k ? "bg-white text-ink" : "text-ink-2"}`}>{l}</button>
            ))}
          </div>
        </div>
      </header>

      {groups.length === 0 && <p className="py-10 text-center text-ink-3">{filter === "check" ? "Nothing looks unusual so far." : filter === "todo" ? "Everything has been counted." : "No items match."}</p>}

      {groups.map((g) => (
        <section key={g.name} className="mt-6">
          <h2 className="t-label text-ink-3 pb-2">{g.name}</h2>
          <ul className="divide-y divide-line border-y border-line bg-plate rounded-tile overflow-hidden">
            {g.rows.map((r) => {
              const e = edits[r.stock_point_id];
              const text = e ? e.text : fmtInput(r.counted_qty);
              const v = parse(text);
              const live = v !== null && !Number.isNaN(v) ? v - Number(e ? r.book_qty : r.expected_qty ?? r.book_qty) : null;
              const showVar = r.counted_qty !== null && !e ? Number(r.variance_qty) : live;
              const flaggedRow = !!r.is_flagged && !e;
              const noteOpen = openNote === r.stock_point_id || (flaggedRow && !!r.note);
              return (
                <li key={r.stock_point_id} className={`px-4 py-3 ${flaggedRow ? "bg-short-wash/40" : ""}`}>
                  <div className="flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold leading-snug">{r.item_name}</p>
                      <p className="text-sm text-ink-3">
                        Book <span className="t-num text-ink-2">{qty(r.book_qty, r.stock_unit)}</span>
                        {r.last_count_qty !== null && <>. Last count {qty(r.last_count_qty)}, {ago(r.last_counted_at)}</>}
                      </p>
                      {showVar !== null && showVar !== 0 && (
                        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                          <span className={`t-num font-semibold ${showVar < 0 ? "text-short" : "text-surplus"}`}>{signedQty(showVar, r.stock_unit)}</span>
                          {r.variance_value !== null && !e && <span className="text-ink-3">{money(r.variance_value, mf, { sign: true })}</span>}
                          {r.expected_usage !== null && Number(r.expected_usage) > 0 && showVar < 0 && (
                            <span className="text-ink-3">usual use about {qty(Math.round(Number(r.expected_usage) * 10) / 10, r.stock_unit)}</span>
                          )}
                          {flaggedRow && <Chip tone="short">Check this</Chip>}
                        </p>
                      )}
                      {r.counted_by_name && !e && r.counted_by_name !== me && <p className="text-xs text-ink-3 mt-0.5">Counted by {r.counted_by_name}</p>}
                      {e?.state === "error" && <p className="text-sm text-short mt-1">{e.error}</p>}
                    </div>
                    <div className="flex flex-col items-end">
                      <label className="sr-only" htmlFor={`q-${r.stock_point_id}`}>{r.item_name}, counted in {r.stock_unit}</label>
                      <div className="flex items-center gap-2">
                        <input
                          id={`q-${r.stock_point_id}`}
                          ref={(el) => { inputs.current[r.stock_point_id] = el; }}
                          inputMode={r.allow_decimal ? "decimal" : "numeric"}
                          enterKeyHint="next"
                          autoComplete="off"
                          value={text}
                          placeholder="—"
                          onChange={(ev) => change(r, { text: ev.target.value })}
                          onBlur={() => edits[r.stock_point_id]?.state === "dirty" && (clearTimeout(timers.current[r.stock_point_id]), save(r.stock_point_id))}
                          onKeyDown={(ev) => { if (ev.key === "Enter") { ev.preventDefault(); focusNext(r.stock_point_id); } }}
                          className={`t-num w-24 sm:w-28 h-14 rounded-[10px] text-right text-2xl px-3 outline-none transition-colors
                            ${text === "" ? "border-2 border-dashed border-line-2 bg-transparent placeholder:text-line-2" : "border-2 border-ink bg-white"}
                            ${e?.state === "error" ? "border-short" : ""} focus:border-orange focus:bg-white`}
                        />
                        <span className="w-10 text-sm text-ink-2">{r.stock_unit}</span>
                      </div>
                      <button type="button" className="mt-1 text-sm text-ink-3 underline underline-offset-2"
                        onClick={() => setOpenNote(openNote === r.stock_point_id ? null : r.stock_point_id)}>
                        {r.note || e?.note ? "Edit note" : flaggedRow ? "Explain" : "Note"}
                      </button>
                    </div>
                  </div>
                  {noteOpen && (
                    <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_auto]">
                      <input value={e?.note ?? r.note ?? ""} onChange={(ev) => change(r, { note: ev.target.value })}
                        placeholder="What happened? e.g. delivery not entered, spilt, moved to kitchen"
                        className="h-11 rounded-[10px] border border-line-2 bg-white px-3 outline-none focus:border-ink" aria-label={`Note for ${r.item_name}`} />
                      {r.track_condition && (
                        <label className="flex items-center gap-2 text-sm text-ink-2">
                          of which damaged
                          <input inputMode="numeric" value={e?.damaged ?? fmtInput(r.damaged_qty)} onChange={(ev) => change(r, { damaged: ev.target.value })}
                            className="t-num w-20 h-11 rounded-[10px] border border-line-2 bg-white px-2 text-right outline-none focus:border-ink" />
                        </label>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <div className="fixed inset-x-0 bottom-16 lg:bottom-0 lg:left-[248px] z-20 border-t border-line bg-plate/95 backdrop-blur px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="max-w-[1160px] mx-auto flex items-center gap-3">
          <p className="flex-1 text-sm text-ink-2">You can leave and come back. Everything is saved as you type.</p>
          <Button size="lg" onClick={() => setReview(true)} disabled={counted.length === 0}>Review {counted.length}</Button>
        </div>
      </div>
    </div>
  );
}

function SaveState({ pending, errors, online }: { pending: number; errors: number; online: boolean }) {
  if (!online) return <Chip tone="hold">Offline, saving on this device</Chip>;
  if (errors) return <Chip tone="short">{errors} not saved yet</Chip>;
  if (pending) return <Chip tone="neutral">Saving…</Chip>;
  return <Chip tone="ok">All saved</Chip>;
}

function Review({ session, rows, edits, mf, readonly, onBack, pending, onNote }: {
  session: Session; rows: SheetRow[]; edits: Record<string, Edit>; mf: MoneyFormat; readonly: boolean; onBack: () => void;
  pending: number; onNote: (r: SheetRow, note: string) => void;
}) {
  const [note, setNote] = useState("");
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<null | { items_counted: number; items_total: number; items_flagged: number; variance_value: number }>(null);
  const counted = rows.filter((r) => r.counted_qty !== null);
  const flagged = counted.filter((r) => r.is_flagged);
  const changed = counted.filter((r) => Number(r.variance_qty) !== 0);
  const net = counted.reduce((a, r) => a + Number(r.variance_value ?? 0), 0);
  const uncounted = rows.length - counted.length;

  if (done) {
    return (
      <div className="max-w-xl mx-auto py-10">
        <p className="t-shout text-6xl">Counted.</p>
        <p className="mt-4 text-lg text-ink-2">
          {done.items_counted} of {done.items_total} items in {session.department} were counted and the stock is updated.
          {done.items_flagged > 0 && ` ${done.items_flagged} discrepanc${done.items_flagged === 1 ? "y was" : "ies were"} sent to your manager.`}
        </p>
        <div className="mt-8 flex gap-3">
          <Link href="/" className="inline-flex h-14 px-6 items-center rounded-[12px] bg-ink text-steel font-semibold">Back to today</Link>
          <Link href="/activity" className="inline-flex h-14 px-6 items-center rounded-[12px] border border-line-2 font-semibold">See activity</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl">
      {!readonly && <button onClick={onBack} className="text-ink-2 underline underline-offset-4">Back to counting</button>}
      <h1 className="t-shout text-5xl mt-3">{readonly ? `${session.department} count` : "Review count"}</h1>
      <p className="mt-2 text-ink-2">
        {readonly ? `${session.status === "submitted" ? "Submitted" : "Discarded"} ${ago(session.submittedAt ?? session.startedAt)}. Started by ${session.startedBy}.`
          : uncounted > 0 ? `${uncounted} item${uncounted === 1 ? "" : "s"} not counted will keep their current quantity.` : "Every item has been counted."}
      </p>

      <dl className="mt-6 grid grid-cols-3 gap-4 border-y border-line py-5">
        <div><dt className="t-label text-ink-3">Counted</dt><dd className="t-num text-3xl mt-1">{counted.length}<span className="text-ink-3 text-xl">/{rows.length}</span></dd></div>
        <div><dt className="t-label text-ink-3">Adjust stock</dt><dd className={`t-num text-3xl mt-1 ${net < 0 ? "text-short" : net > 0 ? "text-surplus" : ""}`}>{money(net, mf, { sign: true })}</dd></div>
        <div><dt className="t-label text-ink-3">To check</dt><dd className={`t-num text-3xl mt-1 ${flagged.length ? "text-short" : ""}`}>{flagged.length}</dd></div>
      </dl>

      {flagged.length > 0 && (
        <section className="mt-8">
          <h2 className="t-title text-2xl">Unusual differences</h2>
          <p className="text-ink-2 mt-1">These are bigger than normal use explains. A short note helps your manager.</p>
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {flagged.map((r) => (
              <li key={r.stock_point_id} className="py-3">
                <div className="flex items-baseline justify-between gap-4">
                  <p className="font-semibold">{r.item_name}</p>
                  <p className="t-num whitespace-nowrap"><span className={Number(r.variance_qty) < 0 ? "text-short" : "text-surplus"}>{signedQty(r.variance_qty, r.stock_unit)}</span> <span className="text-ink-3">{money(r.variance_value, mf, { sign: true })}</span></p>
                </div>
                <p className="text-sm text-ink-3">Book {qty(r.expected_qty)}, counted {qty(r.counted_qty)}{r.expected_usage ? `, usual use about ${qty(Math.round(Number(r.expected_usage) * 10) / 10)}` : ""}</p>
                {readonly ? (r.note && <p className="mt-1 text-ink-2">“{r.note}”</p>) : (
                  <input defaultValue={edits[r.stock_point_id]?.note ?? r.note ?? ""} onChange={(e) => onNote(r, e.target.value)} placeholder="Add a note"
                    className="mt-2 h-11 w-full rounded-[10px] border border-line-2 bg-white px-3 outline-none focus:border-ink" aria-label={`Note for ${r.item_name}`} />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8">
        <h2 className="t-title text-2xl">Changes to stock</h2>
        {changed.length === 0 ? <p className="mt-2 text-ink-3">Every counted item matches the book.</p> : (
          <table className="mt-3 w-full text-left">
            <thead className="t-label text-ink-3"><tr className="border-b border-line"><th className="py-2 font-semibold">Item</th><th className="py-2 font-semibold text-right">Book</th><th className="py-2 font-semibold text-right">Counted</th><th className="py-2 font-semibold text-right">Difference</th></tr></thead>
            <tbody className="divide-y divide-line">
              {changed.map((r) => (
                <tr key={r.stock_point_id}>
                  <td className="py-2.5">{r.item_name}</td>
                  <td className="py-2.5 text-right t-num text-ink-2">{qty(r.expected_qty)}</td>
                  <td className="py-2.5 text-right t-num">{qty(r.counted_qty, r.stock_unit)}</td>
                  <td className={`py-2.5 text-right t-num ${Number(r.variance_qty) < 0 ? "text-short" : "text-surplus"}`}>{signedQty(r.variance_qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {!readonly && (
        <section className="mt-10 border-t border-line pt-6">
          <label className="block">
            <span className="t-label text-ink-2">Note for the whole count (optional)</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
              className="mt-1.5 w-full rounded-[10px] border border-line-2 bg-plate p-3 outline-none focus:border-ink" />
          </label>
          {error && <p role="alert" className="mt-3 text-short font-medium">{error}</p>}
          {pending > 0 && <p className="mt-3 text-hold">Waiting for {pending} entr{pending === 1 ? "y" : "ies"} to save…</p>}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button size="lg" disabled={busy || pending > 0 || counted.length === 0} onClick={() => start(async () => {
              setError(null);
              const r = await submitCount(session.id, note || null);
              if ("error" in r) setError(r.error ?? "Could not submit"); else setDone(r.result);
            })}>{busy ? "Submitting…" : `Submit count of ${counted.length}`}</Button>
            {session.canDiscard && (
              <Button tone="quiet" disabled={busy} onClick={() => {
                const reason = prompt("Discard this count? Nothing will change in stock. Reason (optional):");
                if (reason !== null) start(async () => { const r = await discardCount(session.id, reason); if (r?.error) setError(r.error); });
              }}>Discard count</Button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
