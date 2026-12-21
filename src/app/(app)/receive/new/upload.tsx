"use client";
import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { uploadInvoice, type UploadState } from "../actions";
import { Button } from "@/components/ui";

export function UploadForm({ depts, suppliers, pos, aiReady }: {
  depts: { id: string; name: string }[]; suppliers: { id: string; name: string }[];
  pos: { id: string; po_number: string; supplier_id: string; department_id: string }[]; aiReady: boolean;
}) {
  const [state, action, pending] = useActionState<UploadState, FormData>(uploadInvoice, null);
  const [dept, setDept] = useState(depts[0]?.id ?? "");
  const [supplier, setSupplier] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [manual, setManual] = useState(false);
  const sel = "mt-1 h-12 w-full rounded-[10px] border border-line-2 bg-plate px-3 outline-none focus:border-ink";
  const openPos = pos.filter((p) => p.department_id === dept && (!supplier || p.supplier_id === supplier));

  return (
    <form onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter); startTransition(() => action(data)); }} className="space-y-6">
      <input type="hidden" name="manual" value={manual ? "1" : "0"} />
      {!manual && (
        <label className={`block rounded-tile border-2 border-dashed ${file ? "border-ink bg-plate" : "border-line-2"} p-8 text-center cursor-pointer hover:bg-plate`}>
          <input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" capture="environment" className="sr-only"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          {file ? (
            <span><span className="block t-title text-xl">{file.name}</span><span className="text-ink-3">{(file.size / 1024 / 1024).toFixed(1)} MB. Tap to choose another.</span></span>
          ) : (
            <span><span className="block t-title text-2xl">Photograph the invoice</span><span className="text-ink-2">or choose a PDF. Flat, in good light, all four corners in view.</span></span>
          )}
        </label>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block font-semibold">Receiving for
          <select name="department" className={sel} value={dept} onChange={(e) => setDept(e.target.value)}>
            {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="block font-semibold">Supplier <span className="font-normal text-ink-3">{manual ? "" : "(found from the invoice if left blank)"}</span>
          <select name="supplier" className={sel} value={supplier} onChange={(e) => setSupplier(e.target.value)}>
            <option value="">{manual ? "Choose later" : "Find it on the invoice"}</option>
            {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        {openPos.length > 0 && (
          <label className="block font-semibold sm:col-span-2">Against purchase order
            <select name="po" className={sel} defaultValue="">
              <option value="">{supplier ? "None, or pick it automatically" : "Pick it automatically from the supplier"}</option>
              {openPos.map((p) => <option key={p.id} value={p.id}>{p.po_number}</option>)}
            </select>
          </label>
        )}
      </div>

      {state?.error && (
        <p className="rounded-tile bg-short-wash text-short p-4" role="alert">
          {state.error} {state.duplicateOf && <Link className="font-semibold underline underline-offset-4" href={`/receive/${state.duplicateOf}`}>Open the existing receipt</Link>}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <Button size="lg" disabled={pending || (!manual && !file)}>
          {pending ? (manual ? "Starting…" : aiReady ? "Reading the invoice…" : "Uploading…") : manual ? "Start entering lines" : aiReady ? "Read invoice" : "Upload and enter lines"}
        </Button>
        {(
          <button type="button" className="text-ink-2 underline underline-offset-4" onClick={() => setManual(!manual)}>
            {manual ? "Upload a photo instead" : "No paperwork? Enter it by hand"}
          </button>
        )}
      </div>
      {pending && !manual && aiReady && <p className="text-ink-2" role="status">This usually takes 10 to 40 seconds. Keep this page open.</p>}
    </form>
  );
}
