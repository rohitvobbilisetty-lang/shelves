import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

function env(name: string): string {
  const fromFile = readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split("\n").find((l) => l.startsWith(name + "="))?.slice(name.length + 1);
  const v = process.env[name] ?? fromFile;
  if (!v) throw new Error(`Missing ${name}`);
  return v;
}

export const DB_URL = env("DATABASE_URL");
export const admin = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

export async function connect() {
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  return c;
}

export async function makeUser(label: string) {
  const email = `${label}-${randomUUID().slice(0, 8)}@test.example`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: "test-password-1", email_confirm: true });
  if (error) throw error;
  return { id: data.user.id, email };
}

/** Run fn inside a transaction as the given user (RLS + auth.uid() apply). */
export async function asUser<T>(c: Client, userId: string, fn: (q: Q) => Promise<T>): Promise<T> {
  await c.query("begin");
  try {
    await c.query("set local role authenticated");
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
    const out = await fn(makeQ(c));
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback");
    throw e;
  }
}

export type Q = {
  rows: <R = any>(sql: string, p?: unknown[]) => Promise<R[]>;
  one: <R = any>(sql: string, p?: unknown[]) => Promise<R>;
  val: <R = any>(sql: string, p?: unknown[]) => Promise<R>;
};
export function makeQ(c: Client): Q {
  // each statement runs in a savepoint, so a test can expect one to fail and carry on in the same transaction
  const rows = async (sql: string, p: unknown[] = []) => {
    await c.query("savepoint stmt");
    try {
      const r = (await c.query(sql, p)).rows;
      await c.query("release savepoint stmt");
      return r;
    } catch (e) {
      await c.query("rollback to savepoint stmt");
      throw e;
    }
  };
  return {
    rows,
    one: async (sql, p) => (await rows(sql, p))[0],
    val: async (sql, p) => Object.values((await rows(sql, p))[0] ?? {})[0] as any,
  };
}

/** A user who may create cafés and change licences (the person selling SHELVES). */
let platform: { id: string; email: string } | null = null;
export async function platformAdmin(c: Client) {
  if (!platform) {
    platform = await makeUser("platform");
    await c.query("insert into public.platform_admins (user_id) values ($1)", [platform.id]);
  }
  return platform;
}

/** A small organisation: one outlet, Coffee + Kitchen, an owner, a manager, two baristas, a chef. */
export async function makeOrg(c: Client, opts: { threshold?: number } = {}) {
  const owner = await makeUser("owner");
  const manager = await makeUser("manager");
  const barista = await makeUser("barista");
  const barista2 = await makeUser("barista2");
  const chef = await makeUser("chef");
  const org = await asUser(c, (await platformAdmin(c)).id, (q) =>
    q.val("select public.create_organisation('Test Café','INR','Main',array['Coffee','Kitchen'],$1)", [owner.id]));
  const ids = await asUser(c, owner.id, async (q) => {
    if (opts.threshold !== undefined) await q.rows("update organisations set incident_approval_threshold=$2 where id=$1", [org, opts.threshold]);
    const outlet = await q.val("select id from outlets where org_id=$1", [org]);
    const coffee = await q.val("select id from departments where org_id=$1 and name='Coffee'", [org]);
    const kitchen = await q.val("select id from departments where org_id=$1 and name='Kitchen'", [org]);
    const coffeeLoc = await q.val("select id from locations where department_id=$1", [coffee]);
    const kitchenLoc = await q.val("select id from locations where department_id=$1", [kitchen]);
    await q.rows("select public.add_member($1,$2,'outlet_manager',$3,null)", [org, manager.email, outlet]);
    await q.rows("select public.add_member($1,$2,'staff',null,$3,true,false)", [org, barista.email, coffee]);
    await q.rows("select public.add_member($1,$2,'staff',null,$3,false,false)", [org, barista2.email, coffee]);
    await q.rows("select public.add_member($1,$2,'department_manager',null,$3,true,false)", [org, chef.email, kitchen]);
    const cat = await q.val("select id from categories where org_id=$1 and kind='perishable'", [org]);
    const catS = await q.val("select id from categories where org_id=$1 and kind='serviceware'", [org]);
    const supplier = await q.val("insert into suppliers (org_id,name) values ($1,'Dairy Co') returning id", [org]);
    const mkItem = async (sku: string, name: string, unit: string, punit: string, factor: number, price: number, category = cat, decimal = true, approval = false) =>
      q.val(`insert into items (org_id,sku,name,category_id,stock_unit,purchase_unit,purchase_factor,purchase_price,allow_decimal,requires_approval,default_supplier_id)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`, [org, sku, name, category, unit, punit, factor, price, decimal, approval, supplier]);
    const milk = await mkItem("MILK", "Whole milk", "L", "crate", 12, 600);
    const cup = await mkItem("CUP180", "Cappuccino Cup 180ml", "pc", "pc", 1, 240, catS, false);
    const machine = await mkItem("EQ1", "Espresso machine", "unit", "unit", 1, 300000, catS, false, true);
    const butter = await mkItem("BUT", "Butter", "kg", "block", 0.5, 250);
    const sp = async (item: string, loc: string) =>
      q.val("insert into stock_points (org_id,item_id,location_id,min_qty,par_qty) values ($1,$2,$3,1,10) returning id", [org, item, loc]);
    return {
      org, outlet, coffee, kitchen, coffeeLoc, kitchenLoc, supplier,
      milk, cup, machine, butter,
      spMilk: await sp(milk, coffeeLoc), spCup: await sp(cup, coffeeLoc), spMachine: await sp(machine, coffeeLoc),
      spButter: await sp(butter, kitchenLoc),
    };
  });
  return { ...ids, owner, manager, barista, barista2, chef };
}

/** Post an opening balance directly through the engine (as the database owner). */
export async function opening(c: Client, stockPoint: string, qty: number, unitCost: number, actor: string) {
  await c.query(`select app.post_movement($1,'opening_balance',$2,$3,'opening',null,'Opening',$4,$5)`,
    [stockPoint, qty, unitCost, actor, `opening:${stockPoint}:${randomUUID()}`]);
}

export async function balance(c: Client, stockPoint: string) {
  const r = (await c.query("select qty::float8 qty, avg_cost::float8 avg from stock_balances where stock_point_id=$1", [stockPoint])).rows[0];
  return r as { qty: number; avg: number };
}

export async function ledgerSum(c: Client, stockPoint: string) {
  return Number((await c.query("select coalesce(sum(qty),0)::float8 s from stock_movements where stock_point_id=$1", [stockPoint])).rows[0].s);
}

export const uuid = randomUUID;
