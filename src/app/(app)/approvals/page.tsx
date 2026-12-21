import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { ago, dateTime, money, qty, reasonLabel } from "@/lib/format";
import { Chip, Empty, PageHead } from "@/components/ui";
import { DecisionForm } from "./decision";

export const metadata = { title: "Approvals" };

type Inc = {
  id: string; reason: string; qty: number; entered_qty: number; entered_unit: string; description: string | null; photo_paths: string[];
  estimated_value: number; status: string; approval_reason: string | null; reported_at: string; reported_by: string; decided_at: string | null; decision_note: string | null;
  items: { name: string; stock_unit: string }; departments: { name: string }; reporter: { full_name: string }; decider: { full_name: string } | null;
  stock_points: { stock_balances: { qty: number } | null } | null;
};

export default async function Approvals() {
  const s = await requireSession();
  const supabase = await supabaseServer();
  const mf = { currency: s.org.currency_code, locale: s.org.locale };
  const sel = "id, reason, qty, entered_qty, entered_unit, description, photo_paths, estimated_value, status, approval_reason, reported_at, reported_by, decided_at, decision_note, items(name, stock_unit), departments(name), reporter:profiles!incident_reporter_profile(full_name), decider:profiles!incident_decider_profile(full_name), stock_points(stock_balances(qty))";
  const deptIds = s.approveDepts.map((d) => d.id);
  const [{ data: pending }, { data: decided }] = await Promise.all([
    supabase.from("incidents").select(sel).eq("status", "pending_approval").in("department_id", deptIds).order("estimated_value", { ascending: false }),
    supabase.from("incidents").select(sel).in("status", ["approved", "rejected"]).in("department_id", deptIds).order("decided_at", { ascending: false }).limit(10),
  ]);
  const rows = (pending ?? []) as unknown as Inc[];
  const allPaths = rows.flatMap((r) => r.photo_paths);
  const signed = allPaths.length ? (await supabase.storage.from("incident-photos").createSignedUrls(allPaths, 3600)).data ?? [] : [];
  const url = new Map(signed.map((x) => [x.path, x.signedUrl]));

  return (
    <div>
      <PageHead title="Approvals" sub="Stock only changes after you approve. Rejected reports stay on record with your note." />
      {rows.length === 0 ? <Empty title="Nothing waiting">New requests appear here and in your alerts.</Empty> : (
        <ul className="space-y-4">
          {rows.map((r) => {
            const own = r.reported_by === s.userId && !s.isOwner;
            return (
              <li key={r.id} className="rounded-tile bg-plate border border-line-2 p-5">
                <div className="flex flex-wrap gap-4">
                  {r.photo_paths.length > 0 && (
                    <div className="flex gap-2">
                      {r.photo_paths.map((p) => (
                        <a key={p} href={url.get(p) ?? undefined} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={url.get(p) ?? undefined} alt="Incident photo" className="h-28 w-28 rounded-[10px] object-cover border border-line" />
                        </a>
                      ))}
                    </div>
                  )}
                  <div className="flex-1 min-w-[220px]">
                    <div className="flex flex-wrap items-baseline gap-x-3">
                      <p className="t-title text-2xl">{reasonLabel(r.reason)}: {r.items.name}</p>
                    </div>
                    <p className="mt-1 text-ink-2">
                      <b className="t-num text-ink">{qty(r.entered_qty, r.entered_unit)}</b>
                      {r.entered_unit !== r.items.stock_unit && <> ({qty(r.qty, r.items.stock_unit)})</>}
                      {" "}worth <b className="t-num text-short">{money(r.estimated_value, mf)}</b>. On the books now: {qty(r.stock_points?.stock_balances?.qty, r.items.stock_unit)}.
                    </p>
                    {r.description && <p className="mt-2">“{r.description}”</p>}
                    <p className="mt-2 text-sm text-ink-3">{r.reporter.full_name}, {r.departments.name}, {dateTime(r.reported_at, s.org.timezone)}</p>
                    <p className="mt-2"><Chip tone="hold">{r.approval_reason}</Chip></p>
                  </div>
                </div>
                {own ? <p className="mt-4 text-ink-3">You reported this, so someone else needs to approve it.</p> : <DecisionForm id={r.id} />}
              </li>
            );
          })}
        </ul>
      )}

      {(decided ?? []).length > 0 && (
        <section className="mt-12">
          <h2 className="t-title text-2xl">Recently decided</h2>
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {((decided ?? []) as unknown as Inc[]).map((r) => (
              <li key={r.id} className="py-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="font-semibold flex-1 min-w-[200px]">{reasonLabel(r.reason)}: {r.items.name}</span>
                <span className="t-num">{money(r.estimated_value, mf)}</span>
                <Chip tone={r.status === "approved" ? "ok" : "neutral"}>{r.status === "approved" ? "Approved" : "Rejected"}</Chip>
                <span className="text-sm text-ink-3 w-full">{r.decider?.full_name}, {ago(r.decided_at)}{r.decision_note ? `: “${r.decision_note}”` : ""}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
