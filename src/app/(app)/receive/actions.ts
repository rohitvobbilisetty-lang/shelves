"use server";
import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSession } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { ClaudeInvoiceReader, claudeConfigured } from "@/lib/receiving/claude";
import { ExtractionError, type InvoiceExtraction } from "@/lib/receiving/extraction";
import { findSupplier, suggestMatches, type DraftLine } from "@/lib/receiving/matching";

const MAX_BYTES = 12 * 1024 * 1024;
const TYPES: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export type UploadState = { error?: string; duplicateOf?: string } | null;

export async function uploadInvoice(_: UploadState, form: FormData): Promise<UploadState> {
  const s = await requireSession();
  const dept = s.receiveDepts.find((d) => d.id === form.get("department"));
  if (!dept) return { error: "Choose a department you receive deliveries for." };
  const file = form.get("file");
  const manual = form.get("manual") === "1";
  const supabase = await supabaseServer();
  const supplierChoice = String(form.get("supplier") || "") || null;
  const poChoice = String(form.get("po") || "") || null;

  let documentId: string | null = null;
  let extraction: InvoiceExtraction | null = null;
  let readError: string | null = null;

  if (!manual) {
    if (!(file instanceof File) || file.size === 0) return { error: "Add a photo or PDF of the invoice, or choose to enter it by hand." };
    if (file.size > MAX_BYTES) return { error: "That file is over 12 MB. Take the photo at a lower resolution or export a smaller PDF." };
    const ext = TYPES[file.type];
    if (!ext) return { error: "Upload a PDF, JPEG, PNG or WebP. iPhone photos: choose Most Compatible in camera settings." };
    const bytes = Buffer.from(await file.arrayBuffer());
    const sha = createHash("sha256").update(bytes).digest("hex");

    // the exact same file was uploaded before: send people to that receipt instead of a second copy
    const { data: seen } = await supabase.from("documents").select("id").eq("org_id", s.org.id).eq("sha256", sha).maybeSingle();
    if (seen) {
      const { data: prior } = await supabase.from("receipts").select("id").eq("document_id", seen.id).neq("status", "cancelled").maybeSingle();
      if (prior) return { error: "This exact file has already been uploaded.", duplicateOf: prior.id };
      documentId = seen.id;
    } else {
      const path = `${s.org.id}/${dept.id}/${sha}.${ext}`;
      const up = await supabase.storage.from("invoices").upload(path, bytes, { contentType: file.type, upsert: false });
      if (up.error && !/exists/i.test(up.error.message)) return { error: `Upload failed: ${up.error.message}` };
      const { data: doc, error } = await supabase.from("documents").insert({
        org_id: s.org.id, outlet_id: dept.outlet_id, department_id: dept.id, storage_path: path, mime_type: file.type, sha256: sha, uploaded_by: s.userId,
      }).select("id").single();
      if (error) return { error: error.message };
      documentId = doc.id;
    }

    if (claudeConfigured()) {
      const reader = new ClaudeInvoiceReader();
      const { data: sups } = await supabase.from("suppliers").select("name").eq("org_id", s.org.id).eq("is_active", true);
      try {
        extraction = await reader.read({ bytes, mimeType: file.type }, { currency: s.org.currency_code, knownSuppliers: (sups ?? []).map((x) => x.name) });
        await supabase.from("documents").update({ status: "extracted", provider: reader.provider, model: reader.model, extraction, extracted_at: new Date().toISOString() }).eq("id", documentId);
      } catch (e) {
        readError = e instanceof ExtractionError ? e.message : "The invoice reader is unavailable right now. Enter the lines by hand, or try again later.";
        await supabase.from("documents").update({ status: "failed", provider: reader.provider, model: reader.model, extraction_error: e instanceof Error ? e.message.slice(0, 500) : String(e) }).eq("id", documentId);
      }
    }
  }

  // supplier: the person's choice wins; otherwise what the document says, if it matches a supplier on file
  const { data: suppliers } = await supabase.from("suppliers").select("id, name, tax_id, aliases").eq("org_id", s.org.id).eq("is_active", true);
  const supplierId = supplierChoice ?? (extraction ? findSupplier(suppliers ?? [], extraction.supplier_name, extraction.supplier_tax_id)?.id ?? null : null);

  const lines: DraftLine[] = (extraction?.lines ?? []).map((l) => ({
    description: l.description, supplier_sku: l.supplier_sku, invoice_qty: l.quantity, invoice_unit: l.unit, unit_price: l.unit_price,
    discount: l.discount, tax_rate: l.tax_rate, tax_amount: l.tax_amount,
    // store lines as amounts including tax so valuation can strip it consistently
    line_total: l.line_total !== null && extraction?.line_totals_include_tax === false && l.tax_amount !== null ? l.line_total + l.tax_amount : l.line_total,
  }));
  const suggestions = lines.length ? await suggestMatches(supabase, s.org.id, supplierId, lines, claudeConfigured()) : [];

  // an open order from this supplier for this department is attached when it is the only one
  let poId = poChoice;
  if (!poId && supplierId) {
    const { data: pos } = await supabase.from("purchase_orders").select("id").eq("department_id", dept.id).eq("supplier_id", supplierId).in("status", ["sent", "partially_received"]);
    if (pos?.length === 1) poId = pos[0].id;
  }
  let poLines: { id: string; item_id: string }[] = [];
  if (poId) poLines = (await supabase.from("purchase_order_lines").select("id, item_id").eq("po_id", poId)).data ?? [];

  const { data: receiptId, error } = await supabase.rpc("create_receipt_draft", {
    p_department: dept.id, p_document: documentId, p_supplier: supplierId, p_supplier_name_raw: extraction?.supplier_name ?? null, p_po: poId,
    p_invoice_number: extraction?.invoice_number ?? null, p_invoice_date: validDate(extraction?.invoice_date),
    p_subtotal: extraction?.subtotal ?? null, p_discount: extraction?.discount_total ?? null, p_tax: extraction?.tax_total ?? null, p_total: extraction?.invoice_total ?? null,
    p_lines: lines.map((l, i) => ({ ...l, ...suggestions[i], po_line_id: poLines.find((p) => p.item_id === suggestions[i]?.item_id)?.id ?? null })),
  });
  if (error) return { error: error.message };
  const q = new URLSearchParams();
  if (readError) q.set("read", readError);
  if (!manual && !claudeConfigured()) q.set("read", "No invoice reader is set up, so enter the lines from the paper. Add an Anthropic API key to have them read for you.");
  redirect(`/receive/${receiptId}${q.size ? `?${q}` : ""}`);
}

function validDate(d: string | null | undefined) {
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) ? d : null;
}

/* --------------------------- review edits --------------------------- */

const num = z.union([z.literal("").transform(() => null), z.coerce.number()]).nullable().optional();

const LineSave = z.object({
  line: z.uuid(), decision: z.enum(["confirm", "not_stocked", "unmatch", "keep"]),
  item: z.uuid().nullable().optional(), stock_point: z.uuid().nullable().optional(),
  units: num, received: num, damaged: num, substitution: z.boolean().optional(), note: z.string().max(500).nullable().optional(),
  invoice_qty: num, unit_price: num, line_total: num,
});

export async function saveLine(input: z.input<typeof LineSave>) {
  const p = LineSave.safeParse(input);
  if (!p.success) return { error: "Check the numbers on this line." };
  const supabase = await supabaseServer();
  const v = p.data;
  const { error } = await supabase.rpc("save_receipt_line", {
    p_line: v.line, p_decision: v.decision, p_item: v.item ?? null, p_stock_point: v.stock_point ?? null,
    p_units_per_invoice_unit: v.units ?? null, p_received: v.received ?? null, p_damaged: v.damaged ?? null,
    p_is_substitution: v.substitution ?? false, p_note: v.note ?? null,
    p_invoice_qty: v.invoice_qty ?? null, p_unit_price: v.unit_price ?? null, p_line_total: v.line_total ?? null,
  });
  return error ? { error: error.message } : { ok: true };
}

const Header = z.object({
  receipt: z.uuid(), supplier: z.uuid().nullable(), invoice_number: z.string().max(60).nullable(), invoice_date: z.string().nullable(),
  subtotal: num, tax: num, total: num, po: z.uuid().nullable(), note: z.string().max(500).nullable(),
});

export async function saveHeader(input: z.input<typeof Header>) {
  const p = Header.safeParse(input);
  if (!p.success) return { error: "Check the invoice details." };
  const v = p.data;
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("save_receipt_header", {
    p_receipt: v.receipt, p_supplier: v.supplier, p_invoice_number: v.invoice_number, p_invoice_date: validDate(v.invoice_date),
    p_subtotal: v.subtotal ?? null, p_tax: v.tax ?? null, p_total: v.total ?? null, p_po: v.po, p_note: v.note,
  });
  if (error) return { error: error.message };
  let duplicates: { receipt_id: string; invoice_number: string; status: string; reason: string }[] = [];
  if (v.supplier) {
    const { data: rcpt } = await supabase.from("receipts").select("org_id").eq("id", v.receipt).single();
    duplicates = (await supabase.rpc("find_duplicate_invoice", {
      p_org: rcpt!.org_id, p_supplier: v.supplier, p_invoice_number: v.invoice_number, p_invoice_date: validDate(v.invoice_date), p_total: v.total ?? null, p_exclude: v.receipt,
    })).data ?? [];
  }
  return { ok: true, duplicates };
}

export async function addLine(receipt: string, description: string) {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.rpc("add_receipt_line", { p_receipt: receipt, p_description: description, p_invoice_qty: null, p_invoice_unit: null, p_unit_price: null, p_line_total: null });
  if (error) return { error: error.message };
  revalidatePath(`/receive/${receipt}`);
  return { ok: true, id: data as string };
}

export async function postReceipt(receipt: string) {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("post_receipt", { p_receipt: receipt });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function discardReceipt(receipt: string) {
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("discard_receipt", { p_receipt: receipt });
  if (error) return { error: error.message };
  redirect("/receive");
}

export async function reverseReceipt(receipt: string, reason: string) {
  if (reason.trim().length < 3) return { error: "Say why this delivery is being reversed." };
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("reverse_receipt", { p_receipt: receipt, p_reason: reason.trim() });
  if (error) return { error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function searchItems(q: string) {
  const s = await requireSession();
  const supabase = await supabaseServer();
  const term = q.trim().replace(/[%,()]/g, "");
  if (term.length < 2) return [];
  const { data } = await supabase.from("items").select("id, name, sku, stock_unit, purchase_unit, purchase_factor")
    .eq("org_id", s.org.id).eq("status", "active").or(`name.ilike.%${term}%,sku.ilike.%${term}%`).order("name").limit(12);
  return data ?? [];
}
