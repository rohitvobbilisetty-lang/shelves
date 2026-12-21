import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { AppNav } from "@/components/app-nav";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSession();
  const supabase = await supabaseServer();
  const [{ count: unread }, { count: pending }] = await Promise.all([
    supabase.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", s.userId).is("read_at", null),
    s.approveDepts.length
      ? supabase.from("incidents").select("id", { count: "exact", head: true }).eq("org_id", s.org.id).eq("status", "pending_approval")
          .in("department_id", s.approveDepts.map((d) => d.id)).neq("reported_by", s.isOwner ? "00000000-0000-0000-0000-000000000000" : s.userId)
      : Promise.resolve({ count: 0 }),
  ]);
  return (
    <div className="lg:grid lg:grid-cols-[248px_1fr] min-h-dvh">
      <AppNav
        orgName={s.org.name}
        orgs={s.orgs}
        orgId={s.org.id}
        userName={s.name}
        role={s.role}
        unread={unread ?? 0}
        pending={pending ?? 0}
        canApprove={s.approveDepts.length > 0}
        canReceive={s.receiveDepts.length > 0}
        isManagement={s.isManagement}
      />
      <main className="px-4 pt-4 pb-28 sm:px-6 lg:px-10 lg:pt-10 lg:pb-16 max-w-[1240px] w-full">{children}</main>
    </div>
  );
}
