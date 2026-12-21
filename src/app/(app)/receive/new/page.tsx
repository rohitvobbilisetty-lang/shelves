import { redirect } from "next/navigation";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { claudeConfigured } from "@/lib/receiving/claude";
import { PageHead } from "@/components/ui";
import { UploadForm } from "./upload";

export const metadata = { title: "Receive a delivery" };

export default async function NewReceipt() {
  const s = await requireSession();
  if (!s.receiveDepts.length) redirect("/receive");
  const supabase = await supabaseServer();
  const [{ data: suppliers }, { data: pos }] = await Promise.all([
    supabase.from("suppliers").select("id, name").eq("org_id", s.org.id).eq("is_active", true).order("name"),
    supabase.from("purchase_orders").select("id, po_number, supplier_id, department_id").eq("org_id", s.org.id).in("status", ["sent", "partially_received"]).order("po_number"),
  ]);
  return (
    <div className="max-w-2xl">
      <PageHead title="Receive a delivery" sub={claudeConfigured()
        ? "Take a photo of the invoice or upload the PDF. It is read for you; nothing reaches stock until you have checked every line."
        : "Enter the invoice from the paper. Nothing reaches stock until you have checked every line."} />
      <UploadForm
        depts={s.receiveDepts.map((d) => ({ id: d.id, name: s.outlets.length > 1 ? `${d.name}, ${d.outlet_name}` : d.name }))}
        suppliers={suppliers ?? []} pos={pos ?? []} aiReady={claudeConfigured()} />
    </div>
  );
}
