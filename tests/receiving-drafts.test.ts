import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { asUser, balance, connect, makeOrg, type Q } from "./helpers";

let c: Client;
beforeAll(async () => { c = await connect(); });
afterAll(async () => { await c.end(); });
type Org = Awaited<ReturnType<typeof makeOrg>>;

// what the server action sends after extraction + matching (all of it untrusted)
const createDraft = (q: Q, a: Org, invoice: string, lines: object[]) =>
  q.val("select public.create_receipt_draft($1,null,$2,'Dairy Co Pvt Ltd',null,$3,current_date,null,null,null,null,$4::jsonb)",
    [a.coffee, a.supplier, invoice, JSON.stringify(lines)]) as Promise<string>;
const linesOf = (q: Q, r: string) => q.rows("select * from receipt_lines where receipt_id=$1 order by line_no", [r]);

describe("receipt drafts from the invoice reader", () => {
  it("keeps AI suggestions as suggestions: nothing posts until a person confirms and counts", async () => {
    const a = await makeOrg(c);
    await asUser(c, a.barista.id, async (q) => {
      const r = await createDraft(q, a, "AI-1", [{ description: "FULL CREAM MILK 1L x12", invoice_qty: 2, invoice_unit: "crate", unit_price: 600, line_total: 1200,
        item_id: a.milk, match_confidence: 0.8, match_source: "ai", match_reason: "Same product", units_per_invoice_unit: 12 }]);
      const [l] = await linesOf(q, r);
      expect(l.match_status).toBe("suggested");
      expect(l.received_qty).toBeNull();                          // invoice quantity is not received quantity
      await expect(q.rows("select public.post_receipt($1)", [r])).rejects.toThrow(/confirmed/);
      await q.rows("select public.save_receipt_line($1,'confirm',null,null,null,null,0,false,null)", [l.id]);
      await expect(q.rows("select public.post_receipt($1)", [r])).rejects.toThrow(/physically received/);
      await q.rows("select public.save_receipt_line($1,'keep',null,null,null,24,0,false,null)", [l.id]);
      await q.rows("select public.post_receipt($1)", [r]);
    });
    expect((await balance(c, a.spMilk)).qty).toBe(24);
  });

  it("corrects a wrong AI match before posting: stock lands on the item the person chose", async () => {
    const a = await makeOrg(c);
    await asUser(c, a.barista.id, async (q) => {
      // reader thought "Paper cups 180ml" was milk
      const r = await createDraft(q, a, "AI-2", [{ description: "Paper cups 180ml", invoice_qty: 50, invoice_unit: "pc", unit_price: 5, line_total: 250,
        item_id: a.milk, match_confidence: 0.6, match_source: "ai", units_per_invoice_unit: 12 }]);
      const [l] = await linesOf(q, r);
      await q.rows("select public.save_receipt_line($1,'confirm',$2,null,1,50,0,false,null)", [l.id, a.cup]);
      const [after] = await linesOf(q, r);
      expect(after.match_source).toBe("manual");
      expect(after.stock_point_id).toBe(a.spCup);
      await q.rows("select public.post_receipt($1)", [r]);
    });
    expect((await balance(c, a.spCup)).qty).toBe(50);
    expect((await balance(c, a.spMilk)).qty).toBe(0);
  });

  it("drops suggestions that point outside the organisation's catalogue", async () => {
    const a = await makeOrg(c);
    const other = await makeOrg(c);
    await asUser(c, a.barista.id, async (q) => {
      const r = await createDraft(q, a, "X-1", [{ description: "Milk", invoice_qty: 1, item_id: other.milk, match_confidence: 0.99, match_source: "ai" }]);
      const [l] = await linesOf(q, r);
      expect(l.item_id).toBeNull();
      expect(l.match_status).toBe("unmatched");
      await expect(q.rows("select public.save_receipt_line($1,'confirm',$2,null,null,1,0,false,null)", [l.id, other.milk])).rejects.toThrow(/not found/i);
    });
  });

  it("refuses a stock location that does not hold the item, even through a direct write", async () => {
    const a = await makeOrg(c);
    await asUser(c, a.barista.id, async (q) => {
      const r = await createDraft(q, a, "SP-1", [{ description: "Milk crate", invoice_qty: 1, item_id: a.milk, units_per_invoice_unit: 12 }]);
      const [l] = await linesOf(q, r);
      await expect(q.rows("select public.save_receipt_line($1,'confirm',null,$2,null,12,0,false,null)", [l.id, a.spCup])).rejects.toThrow(/does not stock/);
      // bypass the function and tamper with the row: posting still refuses
      await q.rows("update receipt_lines set match_status='confirmed', stock_point_id=$2, received_qty=12 where id=$1", [l.id, a.spCup]);
      await expect(q.rows("select public.post_receipt($1)", [r])).rejects.toThrow(/wrong stock location/);
    });
  });

  it("only people who receive for the department can start a draft", async () => {
    const a = await makeOrg(c);
    await expect(asUser(c, a.barista2.id, (q) => createDraft(q, a, "P-1", []))).rejects.toThrow(/not authorised/);
    await expect(asUser(c, a.chef.id, (q) => createDraft(q, a, "P-2", []))).rejects.toThrow(/not authorised/);
  });

  it("rejects impossible quantities and learns the supplier's printed name", async () => {
    const a = await makeOrg(c);
    await asUser(c, a.barista.id, async (q) => {
      const r = await createDraft(q, a, "Q-1", [{ description: "Milk", invoice_qty: 1, item_id: a.milk, units_per_invoice_unit: 12 }]);
      const [l] = await linesOf(q, r);
      await expect(q.rows("select public.save_receipt_line($1,'confirm',null,null,null,5,6,false,null)", [l.id])).rejects.toThrow(/Damaged/);
      await expect(q.rows("select public.save_receipt_line($1,'confirm',null,null,null,-1,0,false,null)", [l.id])).rejects.toThrow(/negative/);
      await q.rows("select public.save_receipt_line($1,'confirm',null,null,null,12,0,false,null)", [l.id]);
      await q.rows("select public.post_receipt($1)", [r]);
    });
    const s = await c.query("select aliases from suppliers where id=$1", [a.supplier]);
    expect(s.rows[0].aliases).toContain("Dairy Co Pvt Ltd");
  });
});
