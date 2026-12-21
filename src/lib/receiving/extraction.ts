import "server-only";
import { z } from "zod";

/**
 * What a document reader returns. Everything here is a reading of the paper, never a decision:
 * it becomes a draft that a person checks before anything reaches stock.
 */
export const InvoiceLine = z.object({
  description: z.string().describe("The line exactly as printed, including pack size text"),
  supplier_sku: z.string().nullable().describe("Supplier item code / HSN-free product code if printed, else null"),
  quantity: z.number().nullable().describe("Quantity billed, as printed. Null if not printed."),
  unit: z.string().nullable().describe("Unit the quantity is billed in, as printed (e.g. 'case', 'kg', 'crate of 12'). Null if none."),
  unit_price: z.number().nullable().describe("Price per billed unit before tax, as printed"),
  discount: z.number().nullable().describe("Discount amount on this line, if printed"),
  tax_rate: z.number().nullable().describe("Total tax rate in percent for this line (e.g. CGST 2.5 + SGST 2.5 = 5)"),
  tax_amount: z.number().nullable().describe("Total tax amount for this line, if printed"),
  line_total: z.number().nullable().describe("Line amount as printed (say in note whether it includes tax)"),
  legibility: z.enum(["clear", "unsure", "illegible"]).describe("How sure you are you read this line correctly"),
  note: z.string().nullable().describe("Anything a receiver should know about this line: crossed out, handwritten change, free item, etc."),
});

export const InvoiceExtraction = z.object({
  document_type: z.enum(["invoice", "delivery_note", "credit_note", "not_an_invoice"]),
  supplier_name: z.string().nullable(),
  supplier_tax_id: z.string().nullable().describe("GSTIN / VAT number of the supplier, if printed"),
  invoice_number: z.string().nullable(),
  invoice_date: z.string().nullable().describe("ISO date YYYY-MM-DD"),
  currency: z.string().nullable().describe("ISO 4217 code if shown or obvious from symbols, else null"),
  subtotal: z.number().nullable(),
  discount_total: z.number().nullable(),
  tax_total: z.number().nullable(),
  invoice_total: z.number().nullable().describe("Grand total payable, as printed"),
  line_totals_include_tax: z.boolean().nullable(),
  lines: z.array(InvoiceLine),
  warnings: z.array(z.string()).describe("Problems with the document itself: blurry, cut off, totals don't add up, pages missing"),
});
export type InvoiceExtraction = z.infer<typeof InvoiceExtraction>;

export interface DocumentInput { bytes: Buffer; mimeType: string }

/** Replaceable: swap the provider without touching matching, review or posting. */
export interface InvoiceReader {
  readonly provider: string;
  readonly model: string;
  read(doc: DocumentInput, context: { currency: string; knownSuppliers: string[] }): Promise<InvoiceExtraction>;
}

export class ExtractionError extends Error {}
