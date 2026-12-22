import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Client } from "pg";
import { asUser, connect, makeOrg, makeUser, platformAdmin } from "./helpers";

let c: Client;
beforeAll(async () => { c = await connect(); });
afterAll(async () => { await c.end(); });
type Org = Awaited<ReturnType<typeof makeOrg>>;

const setLicence = async (a: Org, status: "active" | "suspended", until: string | null = null) =>
  asUser(c, (await platformAdmin(c)).id, (q) => q.rows("select public.set_licence($1,$2,$3::date)", [a.org, status, until]));

/** What a member can still do: read stock, read the feed, start a count. */
async function reach(a: Org, user: string) {
  return asUser(c, user, async (q) => ({
    items: (await q.rows("select id from items where org_id=$1", [a.org])).length,
    stock: (await q.rows("select stock_point_id from stock_balances where stock_point_id=$1", [a.spMilk])).length,
    events: (await q.rows("select id from activity_events where org_id=$1", [a.org])).length,
    org: await q.one("select name, licence_status from organisations where id=$1", [a.org]),
    count: await q.val("select public.start_count($1)", [a.coffee]).then(() => true, () => false),
  }));
}

describe("licences", () => {
  it("only SHELVES creates businesses, and the named owner owns them", async () => {
    const someone = await makeUser("someone");
    await expect(asUser(c, someone.id, (q) => q.rows("select public.create_organisation('Pirate Café')"))).rejects.toThrow(/Only SHELVES/);
    const owner = await makeUser("newowner");
    const org = await asUser(c, (await platformAdmin(c)).id, (q) =>
      q.val("select public.create_organisation('Licensed Café','AED','Marina',array['Bar'],$1,'2027-12-31')", [owner.id]));
    const seen = await asUser(c, owner.id, async (q) => ({
      role: await q.val("select role from memberships where org_id=$1 and user_id=$2", [org, owner.id]),
      org: await q.one("select currency_code, licensed_until::text until from organisations where id=$1", [org]),
      depts: await q.rows("select name from departments where org_id=$1", [org]),
    }));
    expect(seen.role).toBe("owner");
    expect(seen.org).toEqual({ currency_code: "AED", until: "2027-12-31" });
    expect(seen.depts).toEqual([{ name: "Bar" }]);
    // the admin who created it is not a member and sees none of its data
    const adminView = await asUser(c, (await platformAdmin(c)).id, (q) => q.rows("select id from departments where org_id=$1", [org]));
    expect(adminView).toEqual([]);
  });

  it("a suspended café is locked out everywhere but keeps its data; reactivating restores it", async () => {
    const a = await makeOrg(c);
    const before = await reach(a, a.barista.id);
    expect(before.items).toBeGreaterThan(0);
    expect(before.stock).toBe(1);
    expect(before.count).toBe(true);

    await setLicence(a, "suspended");
    for (const u of [a.owner.id, a.manager.id, a.barista.id]) {
      const r = await reach(a, u);
      expect(r).toMatchObject({ items: 0, stock: 0, events: 0, count: false });
      expect(r.org).toEqual({ name: "Test Café", licence_status: "suspended" });  // so the app can say why
    }
    await expect(asUser(c, a.owner.id, (q) => q.rows("select public.report_incident($1,'breakage',1,null,'x','{}',gen_random_uuid())", [a.spCup])))
      .rejects.toThrow();
    // nothing was deleted
    expect(Number((await c.query("select count(*) n from items where org_id=$1", [a.org])).rows[0].n)).toBe(before.items);

    await setLicence(a, "active");
    expect((await reach(a, a.barista.id)).items).toBe(before.items);
  });

  it("a licence that has run out locks the café the next day; a future date does not", async () => {
    const a = await makeOrg(c);
    await setLicence(a, "active", "2020-01-01");
    expect((await reach(a, a.owner.id)).items).toBe(0);
    await setLicence(a, "active", "2099-01-01");
    expect((await reach(a, a.owner.id)).items).toBeGreaterThan(0);
  });

  it("owners cannot change their own licence; only SHELVES can, and every change is logged", async () => {
    const a = await makeOrg(c);
    await expect(asUser(c, a.owner.id, (q) => q.rows("select public.set_licence($1,'active','2099-01-01')", [a.org]))).rejects.toThrow(/Only SHELVES/);
    await expect(asUser(c, a.owner.id, (q) => q.rows("update organisations set licensed_until='2099-01-01' where id=$1", [a.org]))).rejects.toThrow(/permission/);
    await expect(asUser(c, a.owner.id, (q) => q.rows("select * from public.admin_organisations()"))).rejects.toThrow(/Not permitted/);
    await setLicence(a, "suspended");
    await setLicence(a, "active", "2099-06-30");
    await setLicence(a, "active", "2099-06-30");
    const log = (await c.query("select title from activity_events where org_id=$1 and event_type='organisation.licence_changed' order by occurred_at", [a.org])).rows;
    expect(log.map((r) => r.title)).toEqual(["Licence suspended", "Licence active until 30 Jun 2099", "Licence active until 30 Jun 2099"]);
  });

  it("owners manage everyone, managers only their own people, staff nobody", async () => {
    const a = await makeOrg(c);
    const can = (who: string, target: string) => asUser(c, who, (q) => q.val("select public.can_manage_person($1,$2)", [a.org, target]));
    expect(await can(a.owner.id, a.manager.id)).toBe(true);
    expect(await can(a.owner.id, a.barista.id)).toBe(true);
    expect(await can(a.owner.id, a.owner.id)).toBe(false);          // not yourself
    expect(await can(a.manager.id, a.barista.id)).toBe(true);       // outlet manager, barista in that outlet
    expect(await can(a.manager.id, a.owner.id)).toBe(false);
    expect(await can(a.barista.id, a.barista2.id)).toBe(false);
    const add = (who: string, role: string) => asUser(c, who, (q) => q.val("select public.can_add_person($1,$2::member_role,$3,null)", [a.org, role, a.outlet]));
    expect(await add(a.manager.id, "staff")).toBe(true);
    expect(await add(a.manager.id, "owner")).toBe(false);
    expect(await add(a.barista.id, "staff")).toBe(false);
  });

  it("removing someone ends their access at once", async () => {
    const a = await makeOrg(c);
    await expect(asUser(c, a.barista.id, (q) => q.rows("select public.remove_person($1,$2)", [a.org, a.barista2.id]))).rejects.toThrow(/can't remove/);
    await asUser(c, a.manager.id, (q) => q.rows("select public.remove_person($1,$2)", [a.org, a.barista.id]));
    const r = await reach(a, a.barista.id);
    expect(r).toMatchObject({ items: 0, stock: 0, count: false });
  });
});
