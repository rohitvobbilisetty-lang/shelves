import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { rerankMatches, type RerankInput } from "./claude";

export interface DraftLine {
  description: string; supplier_sku: string | null; invoice_qty: number | null; invoice_unit: string | null;
  unit_price: number | null; discount: number | null; tax_rate: number | null; tax_amount: number | null; line_total: number | null;
}
export interface Suggestion {
  item_id: string | null; match_confidence: number | null; match_source: "memory" | "sku" | "similarity" | "ai" | null;
  match_reason: string | null; units_per_invoice_unit: number;
}
type Candidate = { item_id: string; sku: string; name: string; stock_unit: string; purchase_unit: string; purchase_factor: number; similarity: number; memory: boolean; memory_units: number | null };

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** How many stock units one billed unit holds, and how sure we are of it. */
function unitsFor(c: Candidate, invoiceUnit: string | null): { units: number; note: string | null } {
  if (c.memory && c.memory_units) return { units: Number(c.memory_units), note: null };
  const u = norm(invoiceUnit);
  if (u && (u === norm(c.stock_unit) || u === norm(c.stock_unit).replace(/s$/, ""))) return { units: 1, note: null };
  const pu = norm(c.purchase_unit).split(" ")[0];
  if (u && pu && (u.includes(pu) || pu.includes(u))) return { units: Number(c.purchase_factor), note: null };
  return { units: Number(c.purchase_factor), note: `Check the pack size: assumed 1 ${invoiceUnit ?? "billed unit"} = ${Number(c.purchase_factor)} ${c.stock_unit}` };
}

/**
 * Suggest an item for each line. Order of trust:
 *   1. memory  – this supplier's exact wording was confirmed by a person before
 *   2. sku     – the supplier's product code was confirmed before
 *   3. similarity – trigram similarity on names and past wordings
 *   4. ai      – Claude picks among the database's candidates for lines still in doubt
 * None of these confirms anything: each line is "suggested" until a person confirms it.
 */
export async function suggestMatches(supabase: SupabaseClient, orgId: string, supplierId: string | null, lines: DraftLine[], useAi: boolean): Promise<Suggestion[]> {
  const skuMemory = new Map<string, { item_id: string; units: number }>();
  if (supplierId) {
    const { data } = await supabase.from("supplier_items").select("supplier_sku, item_id, units_per_invoice_unit").eq("supplier_id", supplierId).not("supplier_sku", "is", null);
    for (const r of data ?? []) skuMemory.set(norm(r.supplier_sku), { item_id: r.item_id, units: Number(r.units_per_invoice_unit) });
  }
  const candidates: Candidate[][] = await Promise.all(lines.map(async (l) => {
    const { data } = await supabase.rpc("match_candidates", { p_org: orgId, p_supplier: supplierId, p_description: l.description, p_limit: 6 });
    return (data ?? []) as Candidate[];
  }));

  const out: Suggestion[] = lines.map((l, i) => {
    const cs = candidates[i];
    const none: Suggestion = { item_id: null, match_confidence: null, match_source: null, match_reason: null, units_per_invoice_unit: 1 };
    const mem = cs.find((c) => c.memory);
    if (mem) return { item_id: mem.item_id, match_confidence: 0.97, match_source: "memory", match_reason: "This supplier's wording was confirmed before", units_per_invoice_unit: Number(mem.memory_units ?? mem.purchase_factor) };
    const sku = l.supplier_sku ? skuMemory.get(norm(l.supplier_sku)) : undefined;
    if (sku) return { item_id: sku.item_id, match_confidence: 0.92, match_source: "sku", match_reason: `Supplier code ${l.supplier_sku} was confirmed before`, units_per_invoice_unit: sku.units };
    const best = cs[0];
    if (!best || best.similarity < 0.3) return none;
    const u = unitsFor(best, l.invoice_unit);
    const runnerUp = cs[1]?.similarity ?? 0;
    // a clear lexical winner; otherwise leave it for the AI stage (or a person)
    if (best.similarity >= 0.6 && best.similarity - runnerUp >= 0.12) {
      return { item_id: best.item_id, match_confidence: Math.min(0.85, best.similarity), match_source: "similarity",
               match_reason: u.note ?? `Name is close to ${best.name}`, units_per_invoice_unit: u.units };
    }
    return { ...none, match_confidence: best.similarity, match_reason: `Closest names: ${cs.slice(0, 3).map((c) => c.name).join(", ")}` };
  });

  if (useAi) {
    const doubtful: RerankInput[] = [];
    out.forEach((s, i) => {
      if (s.item_id || candidates[i].length === 0) return;
      doubtful.push({ line: i + 1, description: lines[i].description, unit: lines[i].invoice_unit,
        candidates: candidates[i].map((c, k) => ({ key: `c${k}`, name: c.name, sku: c.sku, stock_unit: c.stock_unit, purchase_unit: c.purchase_unit })) });
    });
    try {
      const picks = await rerankMatches(doubtful);
      for (const p of picks) {
        const i = p.line - 1;
        const k = p.candidate?.match(/^c(\d+)$/)?.[1];
        const c = k !== undefined ? candidates[i]?.[Number(k)] : undefined;
        // only accept a key we handed out, for a line we asked about
        if (!c || !doubtful.some((d) => d.line === p.line) || p.confidence === "low") continue;
        const u = unitsFor(c, lines[i].invoice_unit);
        out[i] = { item_id: c.item_id, match_confidence: p.confidence === "high" ? 0.8 : 0.6, match_source: "ai",
                   match_reason: [p.reason, u.note].filter(Boolean).join(". "), units_per_invoice_unit: u.units };
      }
    } catch {
      // matching help is optional; the lines stay unmatched for a person to choose
    }
  }
  return out;
}

/** Find the supplier on file from what the document says. Tax ID beats name; aliases come from past receipts. */
export function findSupplier(suppliers: { id: string; name: string; tax_id: string | null; aliases: string[] }[], name: string | null, taxId: string | null) {
  const tid = norm(taxId).replace(/ /g, "");
  if (tid) {
    const byTax = suppliers.find((s) => norm(s.tax_id).replace(/ /g, "") === tid);
    if (byTax) return { id: byTax.id, how: "tax_id" as const };
  }
  const n = norm(name).replace(/\b(pvt|private|ltd|limited|llp|co|company|the|and)\b/g, "").replace(/\s+/g, " ").trim();
  if (!n) return null;
  for (const s of suppliers) {
    for (const cand of [s.name, ...s.aliases]) {
      const c = norm(cand).replace(/\b(pvt|private|ltd|limited|llp|co|company|the|and)\b/g, "").replace(/\s+/g, " ").trim();
      if (c && (c === n || c.startsWith(n) || n.startsWith(c))) return { id: s.id, how: "name" as const };
    }
  }
  return null;
}
