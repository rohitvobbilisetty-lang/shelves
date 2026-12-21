import Link from "next/link";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { Empty, PageHead } from "@/components/ui";
import { severityBar } from "@/components/activity-list";
import { ago } from "@/lib/format";
import { MarkAllRead, OpenAndMark } from "./controls";

export const metadata = { title: "Alerts" };

export default async function Notifications({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const s = await requireSession();
  const { show } = await searchParams;
  const supabase = await supabaseServer();
  let q = supabase.from("notifications").select("id, event_id, title, body, severity, read_at, created_at")
    .eq("org_id", s.org.id).eq("user_id", s.userId).order("created_at", { ascending: false }).limit(100);
  if (show !== "all") q = q.is("read_at", null);
  const { data } = await q;
  const rows = data ?? [];

  return (
    <div className="max-w-3xl">
      <PageHead title="Alerts" sub="Things that need you: approvals, losses, discrepancies and delivery problems in your areas."
        action={rows.some((r) => !r.read_at) ? <MarkAllRead /> : undefined} />
      <div className="mb-4 flex rounded-full bg-steel-2 p-1 text-sm font-semibold w-fit">
        <Link href="/notifications" className={`rounded-full px-3 h-8 grid place-items-center ${show !== "all" ? "bg-white" : "text-ink-2"}`}>Unread</Link>
        <Link href="/notifications?show=all" className={`rounded-full px-3 h-8 grid place-items-center ${show === "all" ? "bg-white" : "text-ink-2"}`}>All</Link>
      </div>
      {rows.length === 0 ? (
        <Empty title={show === "all" ? "No alerts yet" : "You're all caught up"}>
          {show === "all" ? "Alerts appear when something in your areas needs attention." : <>New alerts will show here. <Link className="underline underline-offset-4" href="/notifications?show=all">See earlier alerts</Link></>}
        </Empty>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {rows.map((n) => (
            <li key={n.id} className="flex gap-3 py-3.5">
              <span className={`w-1 self-stretch rounded-full ${severityBar(n.severity)}`} aria-hidden />
              <OpenAndMark id={n.id} unread={!n.read_at} href={`/activity?event=${n.event_id}`}>
                <span className="flex items-baseline justify-between gap-3">
                  <span className={n.read_at ? "text-ink-2" : "font-semibold"}>{n.title}</span>
                  <span className="text-sm text-ink-3 whitespace-nowrap">{ago(n.created_at)}</span>
                </span>
                {n.body && <span className="block text-ink-2 text-[15px] mt-0.5">{n.body}</span>}
              </OpenAndMark>
              {!n.read_at && <span className="mt-2 size-2.5 rounded-full bg-orange shrink-0" aria-label="Unread" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
