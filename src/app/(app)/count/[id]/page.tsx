import { notFound } from "next/navigation";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { CountSheet, type SheetRow } from "./sheet";

export const metadata = { title: "Count" };

export default async function CountSession({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requireSession();
  const supabase = await supabaseServer();
  const { data: session } = await supabase.from("count_sessions")
    .select("id, status, department_id, started_at, submitted_at, items_counted, items_total, items_flagged, variance_value, started_by, profiles!count_started_profile(full_name), departments(name, outlets(name))")
    .eq("id", id).maybeSingle();
  if (!session) notFound();
  const { data: rows, error } = await supabase.rpc("count_sheet", { p_session: id });
  if (error) throw new Error(error.message);
  const sess = session as unknown as {
    id: string; status: string; department_id: string; started_at: string; submitted_at: string | null; started_by: string;
    items_counted: number | null; items_total: number | null; items_flagged: number | null; variance_value: number | null;
    profiles: { full_name: string }; departments: { name: string; outlets: { name: string } };
  };
  return (
    <CountSheet
      session={{
        id: sess.id, status: sess.status, department: sess.departments.name, outlet: sess.departments.outlets.name,
        startedBy: sess.profiles?.full_name, startedAt: sess.started_at, submittedAt: sess.submitted_at,
        canDiscard: sess.started_by === s.userId || s.approveDepts.some((d) => d.id === sess.department_id),
      }}
      initialRows={(rows ?? []) as SheetRow[]}
      mf={{ currency: s.org.currency_code, locale: s.org.locale }}
      me={s.name}
    />
  );
}
