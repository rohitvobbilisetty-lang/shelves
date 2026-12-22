/**
 * Creates a SHELVES admin: the person who creates cafés, owner logins and licences.
 *
 *   npm run make-admin -- <login ID or email> "<Full name>"
 *
 * Prints a one-time password; they choose their own at first sign-in.
 * Reads NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DATABASE_URL from the
 * environment, or from .env.local.
 */
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { existsSync, readFileSync } from "node:fs";
import { randomInt } from "node:crypto";
import { toAuthEmail } from "../src/lib/login-id";

function env(name: string): string {
  const file = new URL("../.env.local", import.meta.url);
  const fromFile = existsSync(file)
    ? readFileSync(file, "utf8").split("\n").find((l) => l.startsWith(name + "="))?.slice(name.length + 1) : undefined;
  const v = process.env[name] || fromFile;
  if (!v) throw new Error(`Missing ${name}`);
  return v;
}

const [loginId, name] = process.argv.slice(2);
const email = loginId ? toAuthEmail(loginId) : null;
if (!email || !name) {
  console.error('Usage: npm run make-admin -- <login ID or email> "<Full name>"');
  process.exit(1);
}

const A = "abcdefghjkmnpqrstuvwxyz23456789";
const password = [0, 1, 2].map(() => Array.from({ length: 4 }, () => A[randomInt(A.length)]).join("")).join("-");

const auth = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const { data, error } = await auth.auth.admin.createUser({
  email, password, email_confirm: true, user_metadata: { full_name: name, must_change_password: true },
});
if (error) { console.error(error.message); process.exit(1); }
const db = new Client({ connectionString: env("DATABASE_URL") });
await db.connect();
await db.query("insert into public.platform_admins (user_id) values ($1) on conflict do nothing", [data.user.id]);
await db.end();
console.log(`SHELVES admin created.\n  Login ID: ${loginId}\n  Password: ${password}\nSign in at /login, then open /admin.`);
