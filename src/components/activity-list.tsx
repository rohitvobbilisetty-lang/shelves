import Link from "next/link";
import { ago, dateTime, money, type MoneyFormat } from "@/lib/format";
import { Chip, type ChipTone } from "./ui";

export type ActivityRow = {
  id: string; event_type: string; category: string; title: string; description: string | null;
  severity: "info" | "notice" | "warning" | "critical"; status: string | null; occurred_at: string;
  actor_id: string | null; metadata: Record<string, unknown>; actor_name: string | null; current_status: string | null;
  department_name?: string | null; outlet_name?: string | null;
};

const STATUS: Record<string, [string, ChipTone]> = {
  pending_approval: ["Waiting for approval", "hold"],
  rejected: ["Rejected", "neutral"],
  approved: ["Approved", "ok"],
  in_progress: ["In progress", "live"],
  partially_received: ["Partly received", "hold"],
};

const CAT: Record<string, string> = {
  count: "Count", adjustment: "Adjustment", incident: "Incident", receiving: "Delivery", purchasing: "Order",
  transfer: "Transfer", approval: "Approval", catalogue: "Catalogue", supplier: "Supplier", asset: "Equipment", organisation: "Setup",
};

export function severityBar(s: ActivityRow["severity"]) {
  return s === "critical" ? "bg-short" : s === "warning" ? "bg-orange" : s === "notice" ? "bg-hold" : "bg-line-2";
}

export function ActivityList({ rows, compact = false, mf, hrefFor }: { rows: ActivityRow[]; compact?: boolean; mf: MoneyFormat; hrefFor?: (id: string) => string }) {
  if (!rows.length) return <p className="mt-4 text-ink-3">Nothing has happened here yet.</p>;
  return (
    <ol className="mt-3 divide-y divide-line border-y border-line">
      {rows.map((r) => {
        const value = typeof r.metadata?.value === "number" || typeof r.metadata?.value === "string" ? Number(r.metadata.value) : null;
        // show the record's state NOW, not when the event happened
        const st = r.current_status ? STATUS[r.current_status] : undefined;
        return (
          <li key={r.id}>
            <Link href={hrefFor ? hrefFor(r.id) : `/activity/${r.id}`} scroll={false}
              className="group flex gap-3 py-3 pr-1 hover:bg-steel-2/60 -mx-2 px-2 rounded-md">
              <span className={`mt-1.5 w-1 self-stretch rounded-full ${severityBar(r.severity)}`} aria-hidden />
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-2">
                  <p className="font-semibold leading-snug flex-1 min-w-0">{r.title}</p>
                  <time dateTime={r.occurred_at} title={dateTime(r.occurred_at)} className="text-sm text-ink-3 whitespace-nowrap">{ago(r.occurred_at)}</time>
                </div>
                {!compact && r.description && <p className="text-ink-2 mt-0.5 line-clamp-2">{r.description}</p>}
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-3">
                  <span>{CAT[r.category] ?? r.category}</span>
                  {r.actor_name && <span>{r.actor_name}</span>}
                  {r.department_name && <span>{r.department_name}</span>}
                  {value !== null && value !== 0 && !Number.isNaN(value) && <span className="t-num text-ink-2">{money(Math.abs(value), mf)}</span>}
                  {r.severity === "critical" && <Chip tone="short">Needs attention</Chip>}
                  {st && <Chip tone={st[1]}>{st[0]}</Chip>}
                </div>
              </div>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
