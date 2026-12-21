import Link from "next/link";
import { requireSession } from "@/lib/session";
import { EventDetail } from "@/components/event-detail";

export const metadata = { title: "Activity" };

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requireSession();
  return (
    <div className="max-w-3xl">
      <Link href="/activity" className="text-ink-2 underline underline-offset-4">All activity</Link>
      <div className="mt-4"><EventDetail id={id} s={s} /></div>
    </div>
  );
}
