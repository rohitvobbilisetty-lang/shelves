/**
 * Seeds the Kaapi House demo organisation and ~4 weeks of operating history.
 *
 * Every stock change goes through the real workflow functions (submit_count,
 * report_incident, post_receipt …) executed as the relevant demo user, so the
 * ledger, balances and activity feed are exactly what the product would produce.
 * Afterwards each step's rows are re-timestamped to the simulated day.
 *
 *   npx supabase db reset && npm run seed
 */
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DEMO_PASSWORD, items, locations, suppliers, users, type DeptKey, type DemoItem } from "./demo-data";

function env(name: string): string {
  const fromFile = readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split("\n").find((l) => l.startsWith(name + "="))?.slice(name.length + 1);
  const v = process.env[name] ?? fromFile;
  if (!v) throw new Error(`Missing ${name}`);
  return v;
}

const admin = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});
const db = new Client({ connectionString: env("DATABASE_URL") });

// deterministic pseudo-random so the demo is the same every time
let seed = 20261221;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const jitter = (x: number, pct: number) => x * (1 + (rand() * 2 - 1) * pct);
const round = (x: number, dp = 2) => Math.round(x * 10 ** dp) / 10 ** dp;

const uid: Record<string, string> = {};

async function as<T>(userKey: string, fn: () => Promise<T>): Promise<T> {
  await db.query("begin");
  try {
    await db.query("set local role authenticated");
    await db.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: uid[userKey], role: "authenticated" }),
    ]);
    const out = await fn();
    await db.query("commit");
    return out;
  } catch (e) {
    await db.query("rollback");
    throw e;
  }
}

const q = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query(sql, params)).rows as R[];
const one = async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await q<R>(sql, params))[0];

// ---- re-timestamp everything created since `since` to the simulated moment `at` ----
async function backdate(since: Date, at: Date) {
  const shift = `($2::timestamptz + (%c - $1::timestamptz))`;
  const cols: [string, string[]][] = [
    ["stock_movements", ["created_at"]],
    ["activity_events", ["occurred_at"]],
    ["notifications", ["created_at"]],
    ["count_sessions", ["started_at", "last_activity_at", "submitted_at", "cancelled_at"]],
    ["count_lines", ["counted_at"]],
    ["incidents", ["reported_at", "decided_at"]],
    ["receipts", ["created_at", "posted_at"]],
    ["documents", ["uploaded_at", "extracted_at"]],
    ["purchase_orders", ["created_at"]],
    ["stock_balances", ["last_movement_at", "last_counted_at"]],
    ["supplier_items", ["last_confirmed_at"]],
    ["items", ["created_at", "updated_at"]],
    ["memberships", ["created_at"]],
    ["organisations", ["created_at"]],
  ];
  await db.query("begin");
  await db.query("set local session_replication_role = replica"); // lets us bypass append-only guards for seeding only
  for (const [table, cs] of cols) {
    for (const c of cs) {
      await db.query(`update public.${table} set ${c} = ${shift.replace("%c", c)} where ${c} >= $1`, [since, at]);
    }
  }
  await db.query("commit");
}
const now = async () => (await one<{ t: Date }>("select clock_timestamp() as t")).t;

function dayAt(daysAgo: number, hour: number, minute = 0) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  // IST = UTC+5:30
  d.setUTCMinutes(hour * 60 + minute - 330);
  return d;
}

async function step<T>(daysAgo: number, hour: number, minute: number, fn: () => Promise<T>) {
  const since = await now();
  const at = dayAt(daysAgo, hour, minute);
  // usage estimates read app.clock(); point it at the simulated moment for this step
  await db.query("select set_config('shelves.sim_now', $1, false)", [at.toISOString()]);
  const out = await fn();
  await db.query("select set_config('shelves.sim_now', '', false)");
  await backdate(since, at);
  return out;
}

// =============================================================================
async function main() {
  await db.connect();
  const existing = await one<{ n: string }>("select count(*) n from public.organisations");
  if (Number(existing.n) > 0) throw new Error("Database is not empty. Run `npx supabase db reset` first.");

  // ---- users ----------------------------------------------------------------
  for (const u of users) {
    const { data, error } = await admin.auth.admin.createUser({
      email: u.email, password: DEMO_PASSWORD, email_confirm: true, user_metadata: { full_name: u.name },
    });
    if (error) throw error;
    uid[u.key] = data.user.id;
  }
  await q("insert into public.platform_admins (user_id) values ($1)", [uid.admin]);
  console.log("✓ users");

  // ---- organisation & structure --------------------------------------------
  const ids = {
    org: "", outlets: {} as Record<string, string>, depts: {} as Record<DeptKey, string>,
    locs: {} as Record<string, string>, cats: {} as Record<string, string>, sups: {} as Record<string, string>,
    items: {} as Record<string, string>, sp: {} as Record<string, string>,
  };

  // SHELVES creates the café and hands its owner a login; the owner sets everything else up
  await step(32, 8, 30, () => as("admin", async () => {
    ids.org = (await one<{ id: string }>(
      "select public.create_organisation('Kaapi House', 'INR', 'Indiranagar', array['Coffee','Kitchen','Floor','Housekeeping'], $1) id", [uid.owner])).id;
  }));
  await step(32, 9, 0, () => as("owner", async () => {
    ids.outlets.indiranagar = (await one<{ id: string }>("select id from outlets where org_id=$1", [ids.org])).id;
    await q("update outlets set code='IND', address='12th Main, HAL 2nd Stage, Indiranagar, Bengaluru' where id=$1", [ids.outlets.indiranagar]);
    ids.outlets.hsr = (await one<{ id: string }>(
      "insert into outlets (org_id,name,code,address) values ($1,'HSR Layout kiosk','HSR','27th Main, Sector 2, HSR Layout, Bengaluru') returning id", [ids.org])).id;
    for (const [k, n] of [["coffee", "Coffee"], ["kitchen", "Kitchen"], ["floor", "Floor"], ["housekeeping", "Housekeeping"]] as const) {
      ids.depts[k] = (await one<{ id: string }>("select id from departments where org_id=$1 and name=$2", [ids.org, n])).id;
      // replace the default "<Dept> store" with the real locations
      await q("update locations set is_active=false where department_id=$1", [ids.depts[k]]);
    }
    ids.depts.kiosk = (await one<{ id: string }>(
      "insert into departments (org_id,outlet_id,name) values ($1,$2,'Kiosk bar') returning id", [ids.org, ids.outlets.hsr])).id;
    for (const [dk, locs] of Object.entries(locations) as [DeptKey, (typeof locations)[DeptKey]][]) {
      const outlet = dk === "kiosk" ? ids.outlets.hsr : ids.outlets.indiranagar;
      let i = 0;
      for (const l of locs) {
        ids.locs[l.key] = (await one<{ id: string }>(
          "insert into locations (org_id,outlet_id,department_id,name,kind,sort_order) values ($1,$2,$3,$4,$5,$6) returning id",
          [ids.org, outlet, ids.depts[dk], l.name, l.kind, i++])).id;
      }
    }
    // members
    const m = (email: string, role: string, outlet: string | null, dept: string | null, recv = false, appr = false) =>
      q("select public.add_member($1,$2,$3,$4,$5,$6,$7)", [ids.org, email, role, outlet, dept, recv, appr]);
    await m("manager@kaapi.example", "outlet_manager", ids.outlets.indiranagar, null);
    await m("barista@kaapi.example", "staff", null, ids.depts.coffee, true);
    await m("chef@kaapi.example", "department_manager", null, ids.depts.kitchen, true);
    await m("floor@kaapi.example", "staff", null, ids.depts.floor);
    await m("housekeeping@kaapi.example", "staff", null, ids.depts.housekeeping, true);
    await m("kiosk@kaapi.example", "staff", null, ids.depts.kiosk, true);

    // categories: kinds created by create_organisation; add subcategories
    for (const c of await q<{ id: string; kind: string }>("select id, kind from categories where org_id=$1", [ids.org]))
      ids.cats[c.kind] = c.id;
    for (const it of items) {
      const key = `${it.kind}/${it.sub}`;
      if (it.sub && !ids.cats[key]) {
        ids.cats[key] = (await one<{ id: string }>(
          "insert into categories (org_id,parent_id,name,kind) values ($1,$2,$3,$4) returning id",
          [ids.org, ids.cats[it.kind], it.sub, it.kind])).id;
      }
    }
    for (const s of suppliers) {
      ids.sups[s.key] = (await one<{ id: string }>(
        "insert into suppliers (org_id,name,tax_id,aliases) values ($1,$2,$3,$4) returning id",
        [ids.org, s.name, s.tax_id, s.aliases])).id;
    }
    for (const it of items) {
      ids.items[it.sku] = (await one<{ id: string }>(
        `insert into items (org_id, sku, name, category_id, stock_unit, allow_decimal, purchase_unit, purchase_factor,
            consumption_unit, consumption_factor, default_supplier_id, purchase_price, track_expiry, track_batch,
            track_condition, track_assets, requires_approval, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,auth.uid()) returning id`,
        [ids.org, it.sku, it.name, ids.cats[it.sub ? `${it.kind}/${it.sub}` : it.kind], it.stock_unit,
         it.allow_decimal ?? true, it.purchase_unit, it.purchase_factor, it.consumption_unit ?? null,
         it.consumption_factor ?? null, ids.sups[it.supplier], it.price, !!it.expiry, !!it.batch,
         !!it.condition, !!it.assets, !!it.approval])).id;
      ids.sp[it.sku] = (await one<{ id: string }>(
        "insert into stock_points (org_id,item_id,location_id,min_qty,par_qty) values ($1,$2,$3,$4,$5) returning id",
        [ids.org, ids.items[it.sku], ids.locs[it.loc], it.min, it.par])).id;
      if (it.alsoKiosk) {
        ids.sp[`${it.sku}@kiosk`] = (await one<{ id: string }>(
          "insert into stock_points (org_id,item_id,location_id,min_qty,par_qty) values ($1,$2,$3,$4,$5) returning id",
          [ids.org, ids.items[it.sku], ids.locs[it.alsoKiosk.loc], it.alsoKiosk.min, it.alsoKiosk.par])).id;
      }
      for (const tag of it.assets ?? []) {
        await q("insert into assets (org_id,item_id,stock_point_id,asset_tag,serial_number,condition) values ($1,$2,$3,$4,$5,'good')",
          [ids.org, ids.items[it.sku], ids.sp[it.sku], tag, `SN-${tag.slice(-3)}-${Math.floor(rand() * 90000 + 10000)}`]);
      }
    }
  }));
  console.log("✓ organisation, catalogue:", items.length, "items");

  // ---- opening balances (postgres role, attributed to the owner) -------------
  type Sim = { it: DemoItem; key: string; spId: string; dept: DeptKey; truth: number; dailyUse: number; par: number };
  const sims: Sim[] = [];
  for (const it of items) {
    sims.push({ it, key: it.sku, spId: ids.sp[it.sku], dept: it.dept, truth: it.opening, dailyUse: it.dailyUse, par: it.par });
    if (it.alsoKiosk) sims.push({ it, key: `${it.sku}@kiosk`, spId: ids.sp[`${it.sku}@kiosk`], dept: "kiosk",
      truth: it.alsoKiosk.opening, dailyUse: it.alsoKiosk.dailyUse, par: it.alsoKiosk.par });
  }
  await step(30, 8, 0, async () => {
    await db.query("begin");
    for (const s of sims) {
      await q(`select app.post_movement($1,'opening_balance',$2,$3,'opening',null,'Opening balance',$4,$5)`,
        [s.spId, s.truth, s.it.price / s.it.purchase_factor, uid.owner, `opening:${s.spId}`]);
    }
    const org = await one<{ outlet: string }>("select id outlet from outlets where id=$1", [ids.outlets.indiranagar]);
    await q(`select app.log_activity($1,$2,null,$3,'adjustment.opening','adjustment','Opening balances loaded',$4,'info','posted','organisation',$1::uuid,'{}',null,null,'{}','opening:'||$1::text)`,
      [ids.org, org.outlet, uid.owner, `${sims.length} stock positions across 2 outlets`]);
    await db.query("commit");
  });
  console.log("✓ opening balances");

  // ---- simulation ------------------------------------------------------------
  const deptUser: Record<DeptKey, string> = { coffee: "barista", kitchen: "chef", floor: "floor", housekeeping: "housekeeping", kiosk: "kiosk" };
  const receiver: Record<DeptKey, string> = { coffee: "barista", kitchen: "chef", floor: "manager", housekeeping: "housekeeping", kiosk: "kiosk" };
  const supplierDays: Record<string, number[]> = {     // days of week (0 = Sun) each supplier delivers
    dairy: [1, 3, 5], produce: [1, 4], roaster: [2], grocer: [3], packaging: [4], cleaning: [5], hospitality: [],
  };
  const gst: Record<string, number> = { dairy: 5, produce: 0, roaster: 5, grocer: 12, packaging: 18, cleaning: 18, hospitality: 18 };
  const countDays: Record<DeptKey, number[]> = {
    coffee: [28, 21, 14, 7, 1], kitchen: [27, 20, 13, 6], floor: [26, 12], housekeeping: [25, 11], kiosk: [21, 7],
  };
  let invoiceSeq = 4410;

  async function deliver(daysAgo: number, supKey: string, opts: { short?: string; damaged?: string; poId?: string; poLines?: Record<string, string> } = {}) {
    const lines: { s: Sim; packs: number; price: number }[] = [];
    for (const s of sims.filter((x) => x.it.supplier === supKey && x.dailyUse > 0)) {
      const daysCover = supKey === "dairy" || supKey === "produce" ? 3.5 : 8;
      const need = s.par + s.dailyUse * daysCover * 0.3 - s.truth;
      if (need <= s.par * 0.25) continue;
      const packs = Math.max(1, Math.ceil(need / s.it.purchase_factor));
      if (rand() < 0.08) s.it.price = round(jitter(s.it.price, 0.07));   // occasional supplier price move
      lines.push({ s, packs, price: s.it.price });
    }
    if (!lines.length) return;
    // one receipt per receiving department
    const byDept = new Map<DeptKey, typeof lines>();
    for (const l of lines) byDept.set(l.s.dept, [...(byDept.get(l.s.dept) ?? []), l]);
    for (const [dept, dl] of byDept) {
      await step(daysAgo, dept === "kitchen" ? 8 : 10, Math.floor(rand() * 50), () => as(receiver[dept], async () => {
        const inv = `${supKey.slice(0, 3).toUpperCase()}/${2026}-${invoiceSeq++}`;
        const outlet = dept === "kiosk" ? ids.outlets.hsr : ids.outlets.indiranagar;
        let subtotal = 0, tax = 0;
        const computed = dl.map((l) => {
          const net = round(l.packs * l.price);
          const t = round(net * gst[supKey] / 100);
          subtotal += net; tax += t;
          return { ...l, net, t };
        });
        const r = await one<{ id: string }>(
          `insert into receipts (org_id,outlet_id,department_id,supplier_id,supplier_name_raw,po_id,invoice_number,invoice_date,subtotal,tax_total,invoice_total,created_by)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,auth.uid()) returning id`,
          [ids.org, outlet, ids.depts[dept], ids.sups[supKey], suppliers.find((s) => s.key === supKey)!.name, opts.poId ?? null,
           inv, dayAt(daysAgo, 9).toISOString().slice(0, 10), round(subtotal), round(tax), round(subtotal + tax), ]);
        let n = 1;
        for (const l of computed) {
          const invoiced = l.packs * l.s.it.purchase_factor;
          let received = invoiced, damaged = 0, note: string | null = null;
          if (opts.short === l.s.it.sku) { received = invoiced - l.s.it.purchase_factor; note = "One pack missing from delivery"; }
          if (opts.damaged === l.s.it.sku) { damaged = Math.min(received, Math.max(1, Math.round(l.s.it.purchase_factor / 6))); note = "Damaged in transit — photographed and returned to driver"; }
          await q(`insert into receipt_lines (receipt_id,org_id,line_no,description,invoice_qty,invoice_unit,unit_price,tax_rate,tax_amount,line_total,
                     item_id,stock_point_id,match_confidence,match_source,match_status,units_per_invoice_unit,received_qty,damaged_qty,note,po_line_id)
                   values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,0.99,'memory','confirmed',$13,$14,$15,$16,$17)`,
            [r.id, ids.org, n++, l.s.it.name, l.packs, l.s.it.purchase_unit, l.price, gst[supKey], l.t, round(l.net + l.t),
             ids.items[l.s.it.sku], l.s.spId, l.s.it.purchase_factor, received, damaged, note, opts.poLines?.[l.s.it.sku] ?? null]);
          l.s.truth += received - damaged;
        }
        await q("select public.post_receipt($1)", [r.id]);
      }));
    }
  }

  async function count(daysAgo: number, dept: DeptKey, opts: { partial?: number; errors?: Record<string, number> } = {}) {
    await step(daysAgo, dept === "kitchen" ? 22 : 21, 15, () => as(deptUser[dept], async () => {
      const sid = (await one<{ id: string }>("select public.start_count($1) id", [ids.depts[dept]])).id;
      const deptSims = sims.filter((s) => s.dept === dept);
      for (const s of deptSims) {
        if (opts.partial && rand() > opts.partial) continue;
        let counted = s.truth + (opts.errors?.[s.it.sku] ?? 0);
        counted = s.it.allow_decimal === false ? Math.max(0, Math.round(counted)) : Math.max(0, round(counted, 2));
        const note = opts.errors?.[s.it.sku] ? "Recounted twice — figure confirmed" : null;
        await q("select * from public.save_count_line($1,$2,$3,$4)", [sid, s.spId, counted, note]);
        s.truth = counted - (opts.errors?.[s.it.sku] ?? 0);
      }
      await q("select public.submit_count($1)", [sid]);
    }));
  }

  async function incident(daysAgo: number, hour: number, userKey: string, sku: string, reason: string, qty: number, unit: string | null, desc: string, kiosk = false) {
    const s = sims.find((x) => x.key === (kiosk ? `${sku}@kiosk` : sku))!;
    const out = await step(daysAgo, hour, Math.floor(rand() * 59), () => as(userKey, async () =>
      (await one<{ r: { incident_id: string; status: string } }>(
        "select public.report_incident($1,$2,$3,$4,$5,'{}',$6) r",
        [s.spId, reason, qty, unit ?? s.it.stock_unit, desc, randomUUID()])).r));
    const factor = unit && unit !== s.it.stock_unit ? (unit === s.it.purchase_unit ? s.it.purchase_factor : s.it.consumption_factor ?? 1) : 1;
    if (out.status === "posted") s.truth -= qty * factor;
    return { ...out, sim: s, factor, qty };
  }

  for (let d = 29; d >= 1; d--) {
    const dow = dayAt(d, 12).getUTCDay();
    // physical consumption happens every day; the books only learn about it at the count
    for (const s of sims) s.truth = Math.max(0, s.truth - jitter(s.dailyUse, 0.25));
    for (const [sup, days] of Object.entries(supplierDays)) {
      if (!days.includes(dow)) continue;
      await deliver(d, sup, {
        short: d === 16 && sup === "dairy" ? "COF-004" : undefined,
        damaged: d === 9 && sup === "produce" ? "KIT-002" : undefined,
      });
    }
    for (const [dept, days] of Object.entries(countDays) as [DeptKey, number[]][]) {
      if (!days.includes(d)) continue;
      const errors: Record<string, number> = {};
      if (dept === "coffee" && d === 14) errors["COF-001"] = -2.4;      // beans walking out the door
      if (dept === "kitchen" && d === 13) errors["KIT-004"] = -1.6;     // mozzarella variance
      if (dept === "floor" && d === 12) errors["FLR-006"] = -11;        // missing teaspoons
      if (dept === "coffee" && d === 7) errors["COF-013"] = 12;         // unrecorded delivery
      await count(d, dept, { partial: dept === "kitchen" && d === 20 ? 0.6 : undefined, errors });
    }
  }
  console.log("✓ deliveries and counts");

  // ---- incidents (routine posts immediately; sensitive ones wait for approval) --
  await incident(26, 11, "floor", "FLR-001", "breakage", 2, null, "Dropped tray during lunch rush");
  await incident(24, 15, "barista", "COF-004", "spoilage", 2, null, "Fridge door left ajar overnight");
  await incident(22, 9, "chef", "KIT-010", "expired", 12, null, "Past best-before, found at back of freezer");
  await incident(19, 13, "chef", "KIT-007", "spoilage", 1.5, null, "Overripe, unusable");
  await incident(17, 18, "barista", "COF-012", "spillage", 1.2, null, "Keg tap failed");
  await incident(15, 12, "floor", "FLR-003", "breakage", 3, null, "Glass rack slipped in dish area");
  await incident(12, 16, "chef", "KIT-009", "preparation_wastage", 0.8, null, "Trim and rejected portions");
  await incident(10, 10, "kiosk", "COF-004", "spoilage", 3, null, "Power cut at kiosk, fridge warm", true);
  const big = await incident(8, 17, "barista", "COF-001", "missing_inventory", 3, null, "Two sealed bags not found during restock");
  await step(7, 10, 5, () => as("manager", () => q("select public.decide_incident($1,true,$2)", [big.incident_id, "Checked CCTV — bags were used for the weekend pop-up; approved as loss."])));
  big.sim.truth -= big.qty;
  await incident(6, 14, "barista", "COF-018", "accidental_damage", 1, null, "Pitcher dented after fall");
  await incident(5, 20, "chef", "KIT-002", "breakage", 30, "egg", "Tray fell off the shelf in the chiller");
  await incident(4, 13, "housekeeping", "HSK-004", "spillage", 2, null, "Can split during unloading");
  const reject = await incident(4, 18, "floor", "FLR-006", "missing_inventory", 6, null, "Teaspoons short again after function");
  await step(3, 11, 0, () => as("manager", () => q("select public.decide_incident($1,false,$2)", [reject.incident_id, "Found 6 in the kitchen dish rack — no loss."])));
  // still pending: high value + sensitive equipment
  await incident(2, 16, "barista", "COF-020", "equipment_malfunction", 0, null, "Grinder motor overheating, burning smell. Out of service.");
  await incident(1, 19, "chef", "KIT-004", "spoilage", 4, null, "Chiller compressor failed overnight; temperature log shows 14°C at 6am");
  await incident(1, 21, "floor", "FLR-004", "breakage", 7, null, "Shelf bracket gave way in serviceware cabinet");
  // equipment condition
  await step(2, 16, 40, () => as("barista", async () => {
    const a = await one<{ id: string }>("select id from assets where asset_tag='KH-EQ-003'");
    await q("select public.update_asset($1,'out_of_service','awaiting_parts',$2)", [a.id, "Technician booked, motor replacement needed"]);
  }));
  console.log("✓ incidents");

  // ---- purchase order, partially received ------------------------------------
  const po = await step(5, 11, 0, () => as("manager", async () => {
    const order = [["COF-015", 2000], ["COF-016", 2000], ["COF-017", 3000]] as const;
    const p = await one<{ id: string }>("select public.create_purchase_order($1,$2,'PO-2026-0187',$3,$4) id", [
      ids.depts.coffee, ids.sups.packaging, dayAt(2, 9).toISOString().slice(0, 10),
      JSON.stringify(order.map(([sku, qty]) => {
        const it = items.find((i) => i.sku === sku)!;
        return { stock_point_id: ids.sp[sku], qty, unit_price: it.price / it.purchase_factor };
      }))]);
    const lines: Record<string, string> = {};
    for (const r of await q<{ id: string; item_id: string }>("select id, item_id from purchase_order_lines where po_id=$1", [p.id]))
      lines[Object.keys(ids.items).find((k) => ids.items[k] === r.item_id)!] = r.id;
    return { id: p.id, lines };
  }));
  await step(2, 10, 20, () => as("barista", async () => {
    const r = await one<{ id: string }>(
      `insert into receipts (org_id,outlet_id,department_id,supplier_id,supplier_name_raw,po_id,invoice_number,invoice_date,subtotal,tax_total,invoice_total,created_by)
       values ($1,$2,$3,$4,'Deccan Packaging Works',$5,'DPW/26-27/0931',$6,7100,1278,8378,auth.uid()) returning id`,
      [ids.org, ids.outlets.indiranagar, ids.depts.coffee, ids.sups.packaging, po.id, dayAt(2, 9).toISOString().slice(0, 10)]);
    await q(`insert into receipt_lines (receipt_id,org_id,line_no,description,invoice_qty,invoice_unit,unit_price,tax_rate,tax_amount,line_total,item_id,stock_point_id,match_confidence,match_source,match_status,units_per_invoice_unit,received_qty,po_line_id)
             values ($1,$2,1,'Ripple Paper Cup 8oz White',2,'case (1000)',3200,18,1152,7552,$3,$4,0.97,'similarity','confirmed',1000,2000,$5),
                    ($1,$2,2,'Sip Through Lid 80mm Black',0.5,'case (1000)',1450,18,130.5,855.5,$6,$7,0.95,'similarity','confirmed',1000,500,$8)`,
      [r.id, ids.org, ids.items["COF-015"], ids.sp["COF-015"], po.lines["COF-015"], ids.items["COF-017"], ids.sp["COF-017"], po.lines["COF-017"]]);
    await q("select public.post_receipt($1)", [r.id]);
  }));
  console.log("✓ purchase order (partially received)");

  // ---- today: kitchen count in progress (paused part-way) ----------------------
  await step(0, 7, 40, () => as("chef", async () => {
    const sid = (await one<{ id: string }>("select public.start_count($1) id", [ids.depts.kitchen])).id;
    const ks = sims.filter((s) => s.dept === "kitchen").slice(0, 7);
    for (const s of ks) {
      const c = s.it.allow_decimal === false ? Math.round(s.truth) : round(s.truth, 1);
      await q("select * from public.save_count_line($1,$2,$3)", [sid, s.spId, c]);
    }
  }));
  console.log("✓ kitchen count in progress");

  await db.end();
  console.log("\nDemo ready. Sign in with any of:");
  for (const u of users) console.log(`  ${u.email.padEnd(28)} ${DEMO_PASSWORD}   (${u.name})`);
}

main().catch(async (e) => {
  console.error(e);
  try { await db.end(); } catch {}
  process.exit(1);
});
