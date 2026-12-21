import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { asUser, balance, connect, makeOrg, opening, type Q } from "./helpers";

let c: Client;
beforeAll(async () => { c = await connect(); });
afterAll(async () => { await c.end(); });

type Org = Awaited<ReturnType<typeof makeOrg>>;
type Line = {
  description: string; qty: number; unit: string; price: number; tax?: number;
  item?: string; sp?: string; factor?: number; status?: string; received?: number | null; damaged?: number; po_line?: string;
};

async function draft(q: Q, a: Org, invoice: string, lines: Line[], poId: string | null = null) {
  const r = await q.val(
    `insert into receipts (org_id,outlet_id,department_id,supplier_id,po_id,invoice_number,invoice_date,created_by)
     values ($1,$2,$3,$4,$5,$6,current_date,auth.uid()) returning id`, [a.org, a.outlet, a.coffee, a.supplier, poId, invoice]);
  let n = 1;
  for (const l of lines) {
    const net = l.qty * l.price;
    const tax = Math.round(net * (l.tax ?? 0)) / 100;
    await q.rows(
      `insert into receipt_lines (receipt_id,org_id,line_no,description,invoice_qty,invoice_unit,unit_price,tax_amount,line_total,
          item_id,stock_point_id,match_status,units_per_invoice_unit,received_qty,damaged_qty,po_line_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [r, a.org, n++, l.description, l.qty, l.unit, l.price, tax, net + tax, l.item ?? null, l.sp ?? null,
       l.status ?? "confirmed", l.factor ?? 1, l.received === undefined ? l.qty * (l.factor ?? 1) : l.received, l.damaged ?? 0, l.po_line ?? null]);
  }
  return r as string;
}

describe("goods receiving", () => {
  it("only physically received, undamaged quantity enters stock, valued net of tax", async () => {
    const a = await makeOrg(c);
    const r = await asUser(c, a.barista.id, async (q) => {
      const id = await draft(q, a, "INV-1001", [
        { description: "FULL CREAM MILK 1L x12", qty: 3, unit: "crate", price: 720, tax: 5, item: a.milk, sp: a.spMilk, factor: 12, received: 30, damaged: 2 },
      ]);
      return q.val("select public.post_receipt($1)", [id]);
    });
    expect(r.issues).toBe(1);                                  // short + damaged reported
    const b = await balance(c, a.spMilk);
    expect(b.qty).toBe(28);                                    // 36 invoiced, 30 arrived, 2 damaged
    expect(b.avg).toBe(60);                                    // 720 / 12, tax excluded
    const ev = await c.query("select event_type from activity_events where org_id=$1 and category='receiving' order by occurred_at", [a.org]);
    expect(ev.rows.map((x) => x.event_type)).toEqual(["receiving.posted", "receiving.mismatch"]);
  });

  it("refuses duplicate invoices from the same supplier (number normalised)", async () => {
    const a = await makeOrg(c);
    await asUser(c, a.barista.id, async (q) => {
      const id = await draft(q, a, "INV/2026-77", [{ description: "Milk", qty: 1, unit: "crate", price: 700, item: a.milk, sp: a.spMilk, factor: 12 }]);
      await q.rows("select public.post_receipt($1)", [id]);
    });
    // a second upload of the same invoice, typed slightly differently
    await expect(asUser(c, a.barista.id, async (q) => {
      const id = await draft(q, a, "inv 2026 77", [{ description: "Milk", qty: 1, unit: "crate", price: 700, item: a.milk, sp: a.spMilk, factor: 12 }]);
      await q.rows("select public.post_receipt($1)", [id]);
    })).rejects.toThrow(/duplicate/i);
    expect((await balance(c, a.spMilk)).qty).toBe(12);
    const dupes = await asUser(c, a.barista.id, (q) => q.rows("select * from public.find_duplicate_invoice($1,$2,'INV-2026-77')", [a.org, a.supplier]));
    expect(dupes).toHaveLength(1);
  });

  it("cannot post while a match is only a suggestion, or without a received quantity", async () => {
    const a = await makeOrg(c);
    await expect(asUser(c, a.barista.id, async (q) => {
      const id = await draft(q, a, "INV-2", [{ description: "White Ceramic Coffee Mug 180 ML", qty: 6, unit: "pc", price: 230, item: a.cup, sp: a.spCup, status: "suggested" }]);
      await q.rows("select public.post_receipt($1)", [id]);
    })).rejects.toThrow(/confirmed/);
    await expect(asUser(c, a.barista.id, async (q) => {
      const id = await draft(q, a, "INV-3", [{ description: "Mug", qty: 6, unit: "pc", price: 230, item: a.cup, sp: a.spCup, received: null }]);
      await q.rows("select public.post_receipt($1)", [id]);
    })).rejects.toThrow(/physically received/);
  });

  it("a corrected wrong AI match is posted to the right item and learnt for next time", async () => {
    const a = await makeOrg(c);
    await asUser(c, a.barista.id, async (q) => {
      const id = await draft(q, a, "INV-4", [{ description: "White Ceramic Coffee Mug 180 ML", qty: 6, unit: "pc", price: 230, item: a.milk, sp: a.spMilk, status: "suggested" }]);
      // the person rejects the wrong suggestion (milk) and picks the cup
      await q.rows("update receipt_lines set item_id=$2, stock_point_id=$3, match_status='confirmed', match_source='manual', received_qty=6 where receipt_id=$1", [id, a.cup, a.spCup]);
      await q.rows("select public.post_receipt($1)", [id]);
    });
    expect((await balance(c, a.spCup)).qty).toBe(6);
    expect((await balance(c, a.spMilk)).qty).toBe(0);
    const cands = await asUser(c, a.barista.id, (q) => q.rows("select * from public.match_candidates($1,$2,'White Ceramic Coffee Mug 180 ML')", [a.org, a.supplier]));
    expect(cands[0].item_id).toBe(a.cup);
    expect(cands[0].memory).toBe(true);
    // no duplicate item was created
    expect(Number((await c.query("select count(*) from items where org_id=$1", [a.org])).rows[0].count)).toBe(4);
  });

  it("partial deliveries keep the order open; a later delivery completes it", async () => {
    const a = await makeOrg(c);
    const { po, line } = await asUser(c, a.manager.id, async (q) => {
      const po = await q.val("select public.create_purchase_order($1,$2,'PO-1',current_date,$3)", [a.coffee, a.supplier,
        JSON.stringify([{ stock_point_id: a.spCup, qty: 60, unit_price: 240 }])]);
      return { po, line: await q.val("select id from purchase_order_lines where po_id=$1", [po]) };
    });
    await asUser(c, a.barista.id, async (q) => {
      const id = await draft(q, a, "INV-P1", [{ description: "Cup 180", qty: 36, unit: "pc", price: 240, item: a.cup, sp: a.spCup, po_line: line }], po);
      await q.rows("select public.post_receipt($1)", [id]);
    });
    let s = await c.query("select status from purchase_orders where id=$1", [po]);
    expect(s.rows[0].status).toBe("partially_received");
    const out = await c.query("select outstanding_qty::float8 o from purchase_order_progress where po_line_id=$1", [line]);
    expect(out.rows[0].o).toBe(24);
    await asUser(c, a.barista.id, async (q) => {
      const id = await draft(q, a, "INV-P2", [{ description: "Cup 180", qty: 24, unit: "pc", price: 240, item: a.cup, sp: a.spCup, po_line: line }], po);
      await q.rows("select public.post_receipt($1)", [id]);
    });
    s = await c.query("select status from purchase_orders where id=$1", [po]);
    expect(s.rows[0].status).toBe("received");
    expect((await balance(c, a.spCup)).qty).toBe(60);
  });

  it("a posted receipt is immutable; reversing it restores stock and value", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 12, 50, a.owner.id);
    const id = await asUser(c, a.barista.id, async (q) => {
      const id = await draft(q, a, "INV-R", [{ description: "Milk", qty: 1, unit: "crate", price: 840, item: a.milk, sp: a.spMilk, factor: 12 }]);
      await q.rows("select public.post_receipt($1)", [id]);
      return id;
    });
    expect(await balance(c, a.spMilk)).toEqual({ qty: 24, avg: 60 });
    // RLS hides posted receipts from updates: the statement changes nothing
    await asUser(c, a.barista.id, (q) => q.rows("update receipt_lines set received_qty=100 where receipt_id=$1", [id]));
    const rl = await c.query("select received_qty::float8 r from receipt_lines where receipt_id=$1", [id]);
    expect(rl.rows[0].r).toBe(12);
    // and even the database owner hits the guard
    await expect(c.query("update receipt_lines set received_qty=100 where receipt_id=$1", [id])).rejects.toThrow(/no longer be edited/);
    expect((await balance(c, a.spMilk)).qty).toBe(24);
    await expect(asUser(c, a.barista.id, (q) => q.rows("select public.reverse_receipt($1,'wrong')", [id]))).rejects.toThrow(/manager/);
    await asUser(c, a.manager.id, (q) => q.rows("select public.reverse_receipt($1,'Posted to wrong outlet')", [id]));
    expect(await balance(c, a.spMilk)).toEqual({ qty: 12, avg: 50 });
    const st = await c.query("select status from receipts where id=$1", [id]);
    expect(st.rows[0].status).toBe("cancelled");
  });

  it("clients cannot mark a receipt posted without the posting function", async () => {
    const a = await makeOrg(c);
    await expect(asUser(c, a.barista.id, async (q) => {
      const id = await draft(q, a, "INV-H", [{ description: "Milk", qty: 1, unit: "crate", price: 700, item: a.milk, sp: a.spMilk, factor: 12 }]);
      await q.rows("update receipts set status='posted' where id=$1", [id]);
    })).rejects.toThrow(/row-level security|violates/);
    expect((await balance(c, a.spMilk)).qty).toBe(0);
  });

  it("staff without receiving rights cannot receive", async () => {
    const a = await makeOrg(c);
    await expect(asUser(c, a.barista2.id, async (q) => {
      await draft(q, a, "INV-S", [{ description: "Milk", qty: 1, unit: "crate", price: 700, item: a.milk, sp: a.spMilk, factor: 12 }]);
    })).rejects.toThrow(/row-level security|violates/);
  });
});
