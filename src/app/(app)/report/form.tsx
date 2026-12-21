"use client";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { money, qty, REASONS, type MoneyFormat } from "@/lib/format";
import { Button, Chip } from "@/components/ui";

export type ReportItem = {
  stock_point_id: string; item_id: string; sku: string; item_name: string; stock_unit: string; qty: number; avg_cost: number;
  department_name: string; location_name: string; outlet_name: string; category_kind: string; requires_approval: boolean;
  purchase_unit: string; purchase_factor: number; consumption_unit: string | null; consumption_factor: number | null; allow_decimal: boolean;
  assets: { id: string; asset_tag: string; condition: string }[];
};

/** Shrink photos on the device before upload: fast on kitchen Wi-Fi, still readable. */
async function compress(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.type === "image/heic") return file;
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  return new Promise((res) => canvas.toBlob((b) => res(b ?? file), "image/jpeg", 0.82));
}

export function ReportForm({ items, orgId, threshold, isOwner, mf, multiDept, preselect }: {
  items: ReportItem[]; orgId: string; threshold: number; isOwner: boolean; mf: MoneyFormat; multiDept: boolean; preselect: string | null;
}) {
  const sb = supabaseBrowser();
  const [photos, setPhotos] = useState<{ url: string; blob: Blob }[]>([]);
  const [search, setSearch] = useState("");
  const [pick, setPick] = useState<ReportItem | null>(() => items.find((i) => i.item_id === preselect) ?? null);
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState<string>(pick?.stock_unit ?? "");
  const [reason, setReason] = useState<string>("");
  const [desc, setDesc] = useState("");
  const [asset, setAsset] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<null | { status: string; value: number; reason: string | null }>(null);
  const clientRef = useRef(crypto.randomUUID());
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return items.filter((i) => `${i.item_name} ${i.sku} ${i.location_name}`.toLowerCase().includes(q)).slice(0, 8);
  }, [items, search]);

  const units = pick ? [
    { u: pick.stock_unit, f: 1 },
    ...(pick.purchase_unit !== pick.stock_unit ? [{ u: pick.purchase_unit, f: pick.purchase_factor }] : []),
    ...(pick.consumption_unit && pick.consumption_factor ? [{ u: pick.consumption_unit, f: pick.consumption_factor }] : []),
  ] : [];
  const n = Number(amount.replace(",", "."));
  const factor = units.find((x) => x.u === unit)?.f ?? 1;
  const stockQty = Number.isFinite(n) ? n * factor : 0;
  const value = pick ? stockQty * pick.avg_cost : 0;
  const zeroOk = reason === "equipment_malfunction";
  const needsApproval = !isOwner && !!pick && (pick.requires_approval || value >= threshold || reason === "missing_inventory");
  const valid = !!pick && !!reason && (amount.trim() !== "" && Number.isFinite(n) && n >= 0) && (n > 0 || zeroOk);

  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    const next = await Promise.all([...files].slice(0, 4 - photos.length).map(async (f) => {
      const blob = await compress(f);
      return { url: URL.createObjectURL(blob), blob };
    }));
    setPhotos((p) => [...p, ...next]);
  };

  const submit = async () => {
    if (!pick || !valid) return;
    setBusy(true); setError(null);
    try {
      const paths: string[] = [];
      for (const [i, p] of photos.entries()) {
        const path = `${orgId}/incidents/${clientRef.current}-${i}.jpg`;
        const { error } = await sb.storage.from("incident-photos").upload(path, p.blob, { contentType: p.blob.type || "image/jpeg", upsert: true });
        if (error) throw new Error(`Photo upload failed: ${error.message}`);
        paths.push(path);
      }
      const { data, error } = await sb.rpc("report_incident", {
        p_stock_point: pick.stock_point_id, p_reason: reason, p_qty: n, p_unit: unit, p_description: desc || null,
        p_photo_paths: paths, p_client_ref: clientRef.current, p_asset: asset || null,
      });
      if (error) throw new Error(error.message);
      const r = data as { status: string; estimated_value: number; approval_reason: string | null };
      setDone({ status: r.status, value: Number(r.estimated_value), reason: r.approval_reason });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the report");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="max-w-xl py-6">
        <p className="t-shout text-6xl">{done.status === "posted" ? "Reported." : "Sent for approval."}</p>
        <p className="mt-4 text-lg text-ink-2">
          {done.status === "posted"
            ? `${qty(stockQty, pick!.stock_unit)} of ${pick!.item_name} has been taken off stock (${money(done.value, mf)}).`
            : `${done.reason}. Stock will change once a manager approves it. They have been notified.`}
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button size="lg" tone="ink" onClick={() => { location.href = "/report"; }}>Report something else</Button>
          <Link href="/" className="inline-flex h-14 px-6 items-center rounded-[12px] border border-line-2 font-semibold">Back to today</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl pb-28">
      <h1 className="t-shout text-5xl sm:text-6xl">Report it.</h1>
      <p className="mt-2 text-ink-2">Say what happened and how much. You decide the quantity; nothing is guessed for you.</p>

      {/* photo */}
      <section className="mt-8">
        <h2 className="t-label text-ink-2">Photo</h2>
        <div className="mt-2 flex flex-wrap gap-3">
          {photos.map((p, i) => (
            <div key={p.url} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`Photo ${i + 1}`} className="h-28 w-28 rounded-tile object-cover border border-line" />
              <button onClick={() => setPhotos((x) => x.filter((_, j) => j !== i))} className="absolute -top-2 -right-2 h-7 w-7 rounded-full bg-ink text-steel text-sm" aria-label={`Remove photo ${i + 1}`}>×</button>
            </div>
          ))}
          {photos.length < 4 && (
            <>
              <button onClick={() => camera.current?.click()} className="h-28 w-28 rounded-tile bg-ink text-steel font-semibold flex flex-col items-center justify-center gap-1">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
                Take photo
              </button>
              <button onClick={() => gallery.current?.click()} className="h-28 w-28 rounded-tile border border-dashed border-line-2 text-ink-2 font-semibold">Upload</button>
            </>
          )}
        </div>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => addPhotos(e.target.files)} />
        <input ref={gallery} type="file" accept="image/*" multiple hidden onChange={(e) => addPhotos(e.target.files)} />
      </section>

      {/* item */}
      <section className="mt-8">
        <h2 className="t-label text-ink-2">Item</h2>
        {pick ? (
          <div className="mt-2 flex items-center gap-3 rounded-tile bg-plate border border-line-2 p-4">
            <div className="flex-1">
              <p className="font-semibold text-lg">{pick.item_name}</p>
              <p className="text-ink-3 text-sm">{multiDept ? `${pick.department_name}, ` : ""}{pick.location_name}. On hand {qty(pick.qty, pick.stock_unit)}</p>
            </div>
            <button className="underline underline-offset-4 text-ink-2" onClick={() => { setPick(null); setAsset(""); }}>Change</button>
          </div>
        ) : (
          <div className="mt-2">
            <input autoFocus type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Type to search, e.g. cup, milk, eggs"
              className="h-14 w-full rounded-[12px] border border-line-2 bg-plate px-4 text-lg outline-none focus:border-ink" aria-label="Search items" />
            {results.length > 0 && (
              <ul className="mt-2 divide-y divide-line rounded-tile border border-line bg-plate overflow-hidden">
                {results.map((i) => (
                  <li key={i.stock_point_id}>
                    <button className="w-full text-left px-4 py-3 hover:bg-white" onClick={() => { setPick(i); setUnit(i.stock_unit); setSearch(""); }}>
                      <span className="font-semibold">{i.item_name}</span>
                      <span className="block text-sm text-ink-3">{multiDept ? `${i.department_name}, ` : ""}{i.location_name}. On hand {qty(i.qty, i.stock_unit)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {search.trim() && results.length === 0 && <p className="mt-2 text-ink-3">No item called “{search}” in your departments.</p>}
          </div>
        )}
        {pick && pick.assets.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Which unit">
            {pick.assets.map((a) => (
              <button key={a.id} role="radio" aria-checked={asset === a.id} onClick={() => setAsset(asset === a.id ? "" : a.id)}
                className={`rounded-full px-3 h-9 border font-semibold ${asset === a.id ? "bg-ink text-steel border-ink" : "border-line-2"}`}>{a.asset_tag}</button>
            ))}
          </div>
        )}
      </section>

      {/* reason */}
      <section className="mt-8">
        <h2 className="t-label text-ink-2">What happened</h2>
        <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Reason">
          {REASONS.map((r) => (
            <button key={r.value} role="radio" aria-checked={reason === r.value} onClick={() => setReason(r.value)}
              className={`h-12 rounded-[10px] border px-3 text-left font-semibold ${reason === r.value ? "bg-ink text-steel border-ink" : "bg-plate border-line-2 hover:bg-white"}`}>
              {r.label}
            </button>
          ))}
        </div>
      </section>

      {/* quantity */}
      <section className="mt-8">
        <h2 className="t-label text-ink-2">How much</h2>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" disabled={!pick}
            className="t-num h-16 w-36 rounded-[12px] border-2 border-ink bg-white px-4 text-right text-3xl outline-none focus:border-orange disabled:border-line-2 disabled:bg-transparent" aria-label="Quantity" />
          {units.length > 1 ? (
            <div className="flex rounded-full bg-steel-2 p-1" role="radiogroup" aria-label="Unit">
              {units.map((x) => (
                <button key={x.u} role="radio" aria-checked={unit === x.u} onClick={() => setUnit(x.u)}
                  className={`rounded-full px-3 h-10 font-semibold ${unit === x.u ? "bg-white" : "text-ink-2"}`}>{x.u}</button>
              ))}
            </div>
          ) : <span className="text-lg text-ink-2">{pick?.stock_unit}</span>}
        </div>
        {pick && stockQty > 0 && (
          <p className="mt-2 text-ink-2">
            {unit !== pick.stock_unit && <>{qty(stockQty, pick.stock_unit)}. </>}
            About {money(value, mf)} at current cost.
            {stockQty > pick.qty && <span className="text-hold"> That is more than the {qty(pick.qty, pick.stock_unit)} on the books.</span>}
          </p>
        )}
        {zeroOk && <p className="mt-2 text-ink-3">For an equipment fault you can enter 0 if nothing was lost.</p>}
      </section>

      <section className="mt-8">
        <label className="block">
          <span className="t-label text-ink-2">Details</span>
          <textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={3} placeholder="Where, when, how. Anything a manager would ask."
            className="mt-2 w-full rounded-[12px] border border-line-2 bg-plate p-3 outline-none focus:border-ink" />
        </label>
      </section>

      <div className="fixed inset-x-0 bottom-16 lg:bottom-0 lg:left-[248px] z-20 border-t border-line bg-plate/95 backdrop-blur px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="max-w-2xl flex items-center gap-3">
          <div className="flex-1 text-sm">
            {error ? <p role="alert" className="text-short font-medium">{error}</p>
              : needsApproval ? <Chip tone="hold">Needs manager approval</Chip>
              : valid ? <span className="text-ink-2">Stock updates as soon as you send.</span>
              : <span className="text-ink-3">Choose an item, what happened and how much.</span>}
          </div>
          <Button size="lg" tone="ink" disabled={!valid || busy} onClick={submit}>{busy ? "Sending…" : "Send report"}</Button>
        </div>
      </div>
    </div>
  );
}
