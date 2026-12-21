"use server";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";

export async function switchOrg(form: FormData) {
  const org = String(form.get("org") ?? "");
  (await cookies()).set("shelves_org", org, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  revalidatePath("/", "layout");
}
