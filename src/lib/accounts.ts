import "server-only";
import { randomInt } from "node:crypto";
import { supabaseAdmin } from "./supabase/admin";
import { toAuthEmail, LOGIN_ID_RULE } from "./login-id";

// Account work that needs the service key. Callers must check permission in the database first
// (is_platform_admin, can_add_person, can_manage_person); this module trusts that it has been checked.

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"; // no 0/o, 1/l/i: easy to read aloud or copy from paper

/** A one-time password to hand over, like "k7qm-x3pt-9hzr". The person must change it when they first sign in. */
export function newPassword(): string {
  const group = () => Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
  return `${group()}-${group()}-${group()}`;
}

export type LoginResult = { userId: string; password: string } | { error: string };

export async function createLogin(loginId: string, fullName: string): Promise<LoginResult> {
  const email = toAuthEmail(loginId);
  if (!email) return { error: `A login ID is ${LOGIN_ID_RULE}, or an email address.` };
  const password = newPassword();
  const { data, error } = await supabaseAdmin().auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { full_name: fullName.trim(), must_change_password: true },
  });
  if (error) {
    return { error: /already|exists|registered/i.test(error.message) ? "That login ID is already taken. Try adding the café's name, like priya.kaapi." : error.message };
  }
  return { userId: data.user.id, password };
}

export async function resetPassword(userId: string): Promise<{ password: string } | { error: string }> {
  const admin = supabaseAdmin();
  const { data: u, error: e1 } = await admin.auth.admin.getUserById(userId);
  if (e1 || !u.user) return { error: "Account not found." };
  const password = newPassword();
  const { error } = await admin.auth.admin.updateUserById(userId, {
    password, user_metadata: { ...u.user.user_metadata, must_change_password: true },
  });
  return error ? { error: error.message } : { password };
}

/** Undo a login created a moment ago when the next step failed. */
export async function deleteLogin(userId: string) {
  await supabaseAdmin().auth.admin.deleteUser(userId);
}
