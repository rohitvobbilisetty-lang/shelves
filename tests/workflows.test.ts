import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { asUser, balance, connect, ledgerSum, makeOrg, opening, uuid } from "./helpers";

let c: Client;
beforeAll(async () => { c = await connect(); });
afterAll(async () => { await c.end(); });

const expectError = async (p: Promise<unknown>, match: RegExp) => {
  await expect(p).rejects.toThrow(match);
};

// ─────────────────────────────────────────────────────────────────────────────
describe("tenant isolation", () => {
  it("users never see or touch another organisation's data", async () => {
    const a = await makeOrg(c);
    const b = await makeOrg(c);
    await opening(c, a.spMilk, 10, 50, a.owner.id);

    await asUser(c, b.owner.id, async (q) => {
      expect(await q.rows("select * from items where org_id=$1", [a.org])).toHaveLength(0);
      expect(await q.rows("select * from stock_movements where org_id=$1", [a.org])).toHaveLength(0);
      expect(await q.rows("select * from activity_events where org_id=$1", [a.org])).toHaveLength(0);
      expect(await q.rows("select * from stock_balances where stock_point_id=$1", [a.spMilk])).toHaveLength(0);
      expect(await q.rows("select * from organisations where id=$1", [a.org])).toHaveLength(0);
    });
    await expectError(asUser(c, b.owner.id, (q) => q.rows("select public.start_count($1)", [a.coffee])), /not assigned/);
    await expectError(asUser(c, b.owner.id, (q) =>
      q.rows("select public.report_incident($1,'breakage',1,null,'x','{}',$2)", [a.spCup, uuid()])), /not assigned/);
    await expectError(asUser(c, b.owner.id, (q) =>
      q.rows("insert into items (org_id,sku,name,category_id,stock_unit,purchase_unit) select $1,'X','X',id,'pc','pc' from categories limit 1", [a.org])),
      /row-level security|violates/);
  });

  it("clients cannot write the ledger, balances or activity directly", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 10, 50, a.owner.id);
    await expectError(asUser(c, a.owner.id, (q) => q.rows(
      `insert into stock_movements (org_id,outlet_id,department_id,location_id,stock_point_id,item_id,movement_type,qty,unit_cost,total_value,qty_before,qty_after,avg_cost_after,source_type,idempotency_key)
       values ($1,$2,$3,$4,$5,$6,'correction',100,0,0,0,100,0,'manual','x')`, [a.org, a.outlet, a.coffee, a.coffeeLoc, a.spMilk, a.milk])), /permission denied/);
    await expectError(asUser(c, a.owner.id, (q) => q.rows("update stock_balances set qty=999 where stock_point_id=$1", [a.spMilk])), /permission denied/);
    await expectError(asUser(c, a.owner.id, (q) => q.rows("delete from activity_events where org_id=$1", [a.org])), /permission denied/);
    await expectError(asUser(c, a.owner.id, (q) => q.rows("select app.post_movement($1,'correction',5,null,'manual',null,null,null,'k')", [a.spMilk])), /permission denied/);
  });

  it("ledger and activity are append-only even for the database owner", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 10, 50, a.owner.id);
    await expectError(c.query("update stock_movements set qty=1 where stock_point_id=$1", [a.spMilk]), /append-only/);
    await expectError(c.query("delete from stock_movements where stock_point_id=$1", [a.spMilk]), /append-only/);
    await expectError(c.query("update activity_events set title='x' where org_id=$1", [a.org]), /append-only/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe("role based visibility", () => {
  it("staff see their department; managers their outlet; owners everything", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 10, 50, a.owner.id);
    await opening(c, a.spButter, 4, 500, a.owner.id);
    await asUser(c, a.chef.id, (q) => q.rows("select public.report_incident($1,'spoilage',0.5,null,'Melted','{}',$2)", [a.spButter, uuid()]));

    const kitchenEvents = (q: any) => q.rows("select * from activity_events where department_id=$1", [a.kitchen]);
    expect(await asUser(c, a.barista.id, kitchenEvents)).toHaveLength(0);
    expect(await asUser(c, a.barista.id, (q) => q.rows("select * from stock_balances where stock_point_id=$1", [a.spButter]))).toHaveLength(0);
    expect((await asUser(c, a.manager.id, kitchenEvents) as unknown[]).length).toBeGreaterThan(0);
    expect((await asUser(c, a.owner.id, kitchenEvents) as unknown[]).length).toBeGreaterThan(0);
    // staff cannot count another department
    await expectError(asUser(c, a.barista.id, (q) => q.rows("select public.start_count($1)", [a.kitchen])), /not assigned/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe("inventory counts", () => {
  it("blank is not zero: partial counts adjust only what was counted", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 20, 50, a.owner.id);
    await opening(c, a.spCup, 60, 240, a.owner.id);
    const r = await asUser(c, a.barista.id, async (q) => {
      const s = await q.val("select public.start_count($1)", [a.coffee]);
      await q.rows("select * from public.save_count_line($1,$2,$3)", [s, a.spMilk, 14.5]);
      // cup typed then cleared → back to "not counted"
      await q.rows("select * from public.save_count_line($1,$2,$3)", [s, a.spCup, 0]);
      await q.rows("select * from public.save_count_line($1,$2,null)", [s, a.spCup]);
      return q.val("select public.submit_count($1)", [s]);
    });
    expect(r.items_counted).toBe(1);
    expect((await balance(c, a.spMilk)).qty).toBe(14.5);
    expect((await balance(c, a.spCup)).qty).toBe(60);       // untouched
    expect(await ledgerSum(c, a.spMilk)).toBe(14.5);
  });

  it("whole-unit items reject decimals; negative counts rejected", async () => {
    const a = await makeOrg(c);
    await expectError(asUser(c, a.barista.id, async (q) => {
      const s = await q.val("select public.start_count($1)", [a.coffee]);
      await q.rows("select * from public.save_count_line($1,$2,$3)", [s, a.spCup, 2.5]);
    }), /whole/);
    await expectError(asUser(c, a.barista.id, async (q) => {
      const s = await q.val("select public.start_count($1)", [a.coffee]);
      await q.rows("select * from public.save_count_line($1,$2,$3)", [s, a.spMilk, -1]);
    }), /negative/);
  });

  it("two people counting the same department share one session; only one submit wins", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 20, 50, a.owner.id);
    await opening(c, a.spCup, 60, 240, a.owner.id);
    const s1 = await asUser(c, a.barista.id, (q) => q.val("select public.start_count($1)", [a.coffee]));
    const s2 = await asUser(c, a.barista2.id, (q) => q.val("select public.start_count($1)", [a.coffee]));
    expect(s2).toBe(s1);
    await asUser(c, a.barista.id, (q) => q.rows("select * from public.save_count_line($1,$2,18)", [s1, a.spMilk]));
    await asUser(c, a.barista2.id, (q) => q.rows("select * from public.save_count_line($1,$2,58)", [s1, a.spCup]));

    // simultaneous submits on two connections
    const c2 = await connect();
    try {
      const results = await Promise.allSettled([
        asUser(c, a.barista.id, (q) => q.val("select public.submit_count($1)", [s1])),
        asUser(c2, a.barista2.id, (q) => q.val("select public.submit_count($1)", [s1])),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(String((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason)).toMatch(/already been submitted/);
    } finally { await c2.end(); }
    expect((await balance(c, a.spMilk)).qty).toBe(18);
    expect((await balance(c, a.spCup)).qty).toBe(58);
    // department is free for the next count
    const s3 = await asUser(c, a.barista.id, (q) => q.val("select public.start_count($1)", [a.coffee]));
    expect(s3).not.toBe(s1);
  });

  it("different departments count in parallel", async () => {
    const a = await makeOrg(c);
    const s1 = await asUser(c, a.barista.id, (q) => q.val("select public.start_count($1)", [a.coffee]));
    const s2 = await asUser(c, a.chef.id, (q) => q.val("select public.start_count($1)", [a.kitchen]));
    expect(s1).not.toBe(s2);
  });

  it("a delivery posted while counting is not wiped out by the count", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 20, 50, a.owner.id);
    const s = await asUser(c, a.barista.id, async (q) => {
      const s = await q.val("select public.start_count($1)", [a.coffee]);
      await q.rows("select * from public.save_count_line($1,$2,15)", [s, a.spMilk]);   // book 20, shelf 15
      return s;
    });
    // 12 L arrive after the milk was counted, before submit
    await c.query(`select app.post_movement($1,'direct_purchase_received',12,50,'manual',null,'Delivery',$2,$3)`, [a.spMilk, a.owner.id, `d:${uuid()}`]);
    await asUser(c, a.barista.id, (q) => q.val("select public.submit_count($1)", [s]));
    const b = await balance(c, a.spMilk);
    expect(b.qty).toBe(27);                 // 15 counted + 12 delivered later
    expect(await ledgerSum(c, a.spMilk)).toBe(27);
  });

  it("submitted counts are frozen and leave an activity trail", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 20, 50, a.owner.id);
    const s = await asUser(c, a.barista.id, async (q) => {
      const s = await q.val("select public.start_count($1)", [a.coffee]);
      await q.rows("select * from public.save_count_line($1,$2,5,'Fridge failure?')", [s, a.spMilk]);
      await q.val("select public.submit_count($1)", [s]);
      return s;
    });
    await expectError(asUser(c, a.barista.id, (q) => q.rows("select * from public.save_count_line($1,$2,6)", [s, a.spMilk])), /already been submitted/);
    const ev = await c.query("select event_type, severity from activity_events where subject_id=$1 order by occurred_at", [s]);
    expect(ev.rows.map((r) => r.event_type)).toEqual(["count.started", "count.submitted", "count.discrepancy"]);
    // the discrepancy reached the outlet manager, not the barista who counted
    const n = await c.query("select user_id from notifications n join activity_events e on e.id=n.event_id where e.subject_id=$1 and e.event_type='count.discrepancy'", [s]);
    expect(n.rows.map((r) => r.user_id)).toContain(a.manager.id);
    expect(n.rows.map((r) => r.user_id)).not.toContain(a.barista.id);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe("incidents", () => {
  it("routine incidents post immediately with value computed in the database", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spCup, 60, 240, a.owner.id);
    const r = await asUser(c, a.barista.id, (q) => q.val("select public.report_incident($1,'breakage',2,null,'Dropped','{}',$2)", [a.spCup, uuid()]));
    expect(r.status).toBe("posted");
    expect(Number(r.estimated_value)).toBe(480);
    expect((await balance(c, a.spCup)).qty).toBe(58);
  });

  it("is idempotent on the client reference (double tap)", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spCup, 60, 240, a.owner.id);
    const ref = uuid();
    await asUser(c, a.barista.id, (q) => q.val("select public.report_incident($1,'breakage',1,null,'x','{}',$2)", [a.spCup, ref]));
    const again = await asUser(c, a.barista.id, (q) => q.val("select public.report_incident($1,'breakage',1,null,'x','{}',$2)", [a.spCup, ref]));
    expect(again.duplicate).toBe(true);
    expect((await balance(c, a.spCup)).qty).toBe(59);
  });

  it("high-value incidents wait for approval; no self-approval; rejection needs a note", async () => {
    const a = await makeOrg(c, { threshold: 2000 });
    await opening(c, a.spCup, 60, 240, a.owner.id);
    const r = await asUser(c, a.barista.id, (q) => q.val("select public.report_incident($1,'breakage',10,null,'Shelf collapsed','{}',$2)", [a.spCup, uuid()]));
    expect(r.status).toBe("pending_approval");
    expect((await balance(c, a.spCup)).qty).toBe(60);           // nothing moves until approved
    await expectError(asUser(c, a.barista.id, (q) => q.rows("select public.decide_incident($1,true)", [r.incident_id])), /cannot approve/);
    await expectError(asUser(c, a.manager.id, (q) => q.rows("select public.decide_incident($1,false)", [r.incident_id])), /note/);
    await asUser(c, a.manager.id, (q) => q.rows("select public.decide_incident($1,true,'ok')", [r.incident_id]));
    expect((await balance(c, a.spCup)).qty).toBe(50);
    await expectError(asUser(c, a.manager.id, (q) => q.rows("select public.decide_incident($1,true,'again')", [r.incident_id])), /already been approved/);
  });

  it("sensitive items always need approval; a manager cannot approve their own report", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMachine, 1, 300000, a.owner.id);
    const r = await asUser(c, a.manager.id, (q) => q.val("select public.report_incident($1,'equipment_malfunction',0,null,'Leaking boiler','{}',$2)", [a.spMachine, uuid()]));
    expect(r.status).toBe("pending_approval");
    await expectError(asUser(c, a.manager.id, (q) => q.rows("select public.decide_incident($1,true,'x')", [r.incident_id])), /own report/);
  });

  it("accepts quantities in purchase units and converts them", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 30, 50, a.owner.id);
    await asUser(c, a.barista.id, (q) => q.val("select public.report_incident($1,'spoilage',1,'crate','Warm delivery','{}',$2)", [a.spMilk, uuid()]));
    expect((await balance(c, a.spMilk)).qty).toBe(18);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe("ledger engine", () => {
  it("weighted average cost and reversal", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 10, 50, a.owner.id);                 // 10 @ 50
    await c.query(`select app.post_movement($1,'direct_purchase_received',10,60,'manual',null,'Delivery',$2,$3)`, [a.spMilk, a.owner.id, `x:${uuid()}`]);
    expect(await balance(c, a.spMilk)).toEqual({ qty: 20, avg: 55 });
    const m = await c.query("select id from stock_movements where stock_point_id=$1 and movement_type='direct_purchase_received'", [a.spMilk]);
    await asUser(c, a.manager.id, (q) => q.rows("select public.reverse_movement($1,'Wrong outlet')", [m.rows[0].id]));
    expect(await balance(c, a.spMilk)).toEqual({ qty: 10, avg: 50 });
    await expectError(asUser(c, a.manager.id, (q) => q.rows("select public.reverse_movement($1,'again')", [m.rows[0].id])), /already been reversed/);
    await expectError(asUser(c, a.barista.id, (q) => q.rows("select public.reverse_movement($1,'x')", [m.rows[0].id])), /manager/);
    const ev = await c.query("select corrects_event_id from activity_events where event_type='adjustment.reversed' and org_id=$1", [a.org]);
    expect(ev.rows).toHaveLength(1);
  });

  it("concurrent postings to one stock point never lose updates", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 100, 50, a.owner.id);
    const conns = await Promise.all(Array.from({ length: 6 }, connect));
    try {
      await Promise.all(conns.map((cx, i) =>
        (async () => {
          for (let k = 0; k < 10; k++) {
            await cx.query(`select app.post_movement($1,'consumption',-1,null,'manual',null,'use',$2,$3)`, [a.spMilk, a.owner.id, `c:${i}:${k}:${uuid()}`]);
          }
        })()));
    } finally { await Promise.all(conns.map((x) => x.end())); }
    expect((await balance(c, a.spMilk)).qty).toBe(40);
    expect(await ledgerSum(c, a.spMilk)).toBe(40);
  });

  it("transfers move quantity and value between departments", async () => {
    const a = await makeOrg(c);
    await opening(c, a.spMilk, 24, 50, a.owner.id);
    await asUser(c, a.manager.id, (q) => q.rows("select public.transfer_stock($1,$2,4,'Kitchen needs milk',$3)", [a.spMilk, a.kitchenLoc, uuid()]));
    expect((await balance(c, a.spMilk)).qty).toBe(20);
    const dst = await c.query("select b.qty::float8 qty, b.avg_cost::float8 avg from stock_points sp join stock_balances b on b.stock_point_id=sp.id where sp.item_id=$1 and sp.location_id=$2", [a.milk, a.kitchenLoc]);
    expect(dst.rows[0]).toEqual({ qty: 4, avg: 50 });
  });
});
