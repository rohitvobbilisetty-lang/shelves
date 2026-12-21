import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { ExtractionError, InvoiceExtraction, type DocumentInput, type InvoiceReader } from "./extraction";

const MODEL = process.env.SHELVES_AI_MODEL || "claude-opus-5-5";
const EFFORT = (process.env.SHELVES_AI_EFFORT as "low" | "medium" | "high" | undefined) || "medium";

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic());

const READ_PROMPT = `You are reading a supplier document for a hospitality business's receiving desk.

Transcribe what is printed. Do not correct, complete or judge it:
- Copy every product line, in order, including free or zero-priced lines. Skip only headers, subtotals and tax summary rows.
- Numbers exactly as printed. If a value is not printed, use null rather than working it out.
- Quantities are what the supplier billed. Whether it all arrived is checked later by a person at the door.
- Indian GST invoices often split tax into CGST and SGST (or show IGST): report the combined rate and amount per line.
- If a handwritten change, stamp or crossing-out alters a line, transcribe the printed value and describe the change in that line's note.
- Mark a line "unsure" or "illegible" when you cannot read it confidently. A wrong confident reading costs more than an honest "unsure".
- Use warnings for problems with the whole document: blurry photo, cut-off page, totals that do not add up.`;

async function parse<T extends z.ZodType>(schema: T, content: Anthropic.Beta.BetaContentBlockParam[], system: string, maxTokens = 16000) {
  const response = await anthropic().beta.messages.parse({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: EFFORT, format: betaZodOutputFormat(schema) },
    system,
    messages: [{ role: "user", content }],
  });
  if (response.stop_reason === "refusal") throw new ExtractionError("The document reader declined this document. Enter the lines by hand.");
  if (response.stop_reason === "max_tokens") throw new ExtractionError("The document is too long to read in one go. Enter the remaining lines by hand.");
  if (!response.parsed_output) throw new ExtractionError("The document could not be read. Enter the lines by hand.");
  return { output: response.parsed_output as z.infer<T>, model: response.model };
}

function documentBlock(doc: DocumentInput): Anthropic.Beta.BetaContentBlockParam {
  const data = doc.bytes.toString("base64");
  if (doc.mimeType === "application/pdf") return { type: "document", source: { type: "base64", media_type: "application/pdf", data } };
  const media = (["image/jpeg", "image/png", "image/webp", "image/gif"] as const).find((m) => m === doc.mimeType);
  if (!media) throw new ExtractionError("Upload a PDF, JPEG, PNG or WebP image.");
  return { type: "image", source: { type: "base64", media_type: media, data } };
}

export class ClaudeInvoiceReader implements InvoiceReader {
  readonly provider = "anthropic";
  readonly model = MODEL;
  async read(doc: DocumentInput, context: { currency: string; knownSuppliers: string[] }) {
    const { output } = await parse(InvoiceExtraction, [
      documentBlock(doc),
      { type: "text", text: `The business normally pays in ${context.currency}. Suppliers it already buys from: ${context.knownSuppliers.join("; ") || "none yet"}. Report the supplier name as printed on the document, even if it is close to one of these.` },
    ], READ_PROMPT);
    return output;
  }
}

/* ------------------------------------------------------------------ */
/* Match re-ranking: choose among candidates the database already found */
/* ------------------------------------------------------------------ */

const RerankResult = z.object({
  lines: z.array(z.object({
    line: z.number().describe("The line number given"),
    candidate: z.string().nullable().describe("The chosen candidate's key, or null if none of them is the same product"),
    confidence: z.enum(["high", "medium", "low"]),
    reason: z.string().describe("One short sentence a receiver can check, e.g. 'Same product; invoice says 5L can, catalogue item is per litre'"),
  })),
});

export interface RerankInput {
  line: number; description: string; unit: string | null;
  candidates: { key: string; name: string; sku: string; stock_unit: string; purchase_unit: string }[];
}

const RERANK_PROMPT = `You help a receiving clerk match supplier invoice lines to the business's own catalogue.
For each line, pick the candidate that is the same product, or null when none is. Never pick a merely similar product:
a different size, flavour, grade or brand is a different product. Pack sizes may be written differently (5L can vs per litre)
and still be the same product. Your choice is only a suggestion that a person will confirm.`;

export async function rerankMatches(input: RerankInput[]) {
  if (!input.length) return [];
  const { output } = await parse(RerankResult, [{ type: "text", text: JSON.stringify(input) }], RERANK_PROMPT, 8000);
  return output.lines;
}

export function claudeConfigured() {
  const choice = process.env.SHELVES_AI_PROVIDER;
  if (choice === "none") return false;
  const hasCredential = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE);
  // "anthropic" also covers credentials the SDK finds on its own (an `ant auth login` profile on disk)
  return choice === "anthropic" || hasCredential;
}
