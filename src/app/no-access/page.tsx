import { redirect } from "next/navigation";
import { getSession, isPlatformAdmin } from "@/lib/session";
import { signOut } from "@/app/login/actions";

export const metadata = { title: "No access" };

export default async function NoAccess() {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.orgs.some((o) => o.licensed)) redirect("/");
  if (!s.orgs.length && (await isPlatformAdmin())) redirect("/admin");
  const lapsed = s.orgs[0];
  return (
    <main className="min-h-dvh px-5 py-12 sm:py-20">
      <div className="mx-auto max-w-lg">
        <p className="t-title text-xl">SHELVES</p>
        <h1 className="mt-6 t-shout text-5xl leading-[.9]">{lapsed ? `${lapsed.name} is paused` : "Your login isn't linked to a café"}</h1>
        <p className="mt-4 text-lg text-ink-2">
          {lapsed
            ? "The SHELVES licence for this business has ended or been paused, so nobody can open it for now. Nothing has been deleted: stock, counts and history are all kept and come back as soon as the licence is renewed. Your owner can renew it with SHELVES."
            : "Ask the person who gave you this login to add you to their café."}
        </p>
        <form action={signOut} className="mt-8"><button className="font-semibold underline underline-offset-4">Sign out</button></form>
      </div>
    </main>
  );
}
