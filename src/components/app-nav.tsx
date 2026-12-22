"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { switchOrg } from "@/app/(app)/actions";
import { signOut } from "@/app/login/actions";
import { ROLE_LABELS } from "@/lib/roles";

type Props = {
  orgName: string; orgs: { id: string; name: string }[]; orgId: string; userName: string; role: keyof typeof ROLE_LABELS;
  unread: number; pending: number; canApprove: boolean; canReceive: boolean; isManagement: boolean;
};

export function AppNav(p: Props) {
  const path = usePathname();
  const items = [
    { href: "/", label: "Today", icon: IconHome, show: true },
    { href: "/activity", label: "Activity", icon: IconPulse, show: true },
    { href: "/stock", label: "Stock", icon: IconShelf, show: true },
    { href: "/approvals", label: "Approvals", icon: IconCheck, show: p.canApprove, badge: p.pending },
    { href: "/receive", label: "Deliveries", icon: IconBox, show: p.canReceive },
    { href: "/notifications", label: "Alerts", icon: IconBell, show: true, badge: p.unread },
    { href: "/settings", label: "Settings", icon: IconCog, show: p.isManagement },
  ].filter((i) => i.show);
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const mobile = items.filter((i) => ["/", "/activity", "/stock", p.canApprove ? "/approvals" : "/notifications"].includes(i.href));

  return (
    <>
      {/* desktop rail */}
      <aside className="hidden lg:flex flex-col sticky top-0 h-dvh border-r border-line px-4 py-8">
        <Link href="/" className="flex items-center gap-2.5 px-2">
          <Mark />
          <span className="t-title text-2xl tracking-tight">SHELVES</span>
        </Link>
        <OrgName {...p} className="mt-6 px-2" />
        <nav className="mt-6 flex flex-col gap-0.5" aria-label="Main">
          {items.map((i) => (
            <Link key={i.href} href={i.href} aria-current={active(i.href) ? "page" : undefined}
              className={`flex items-center gap-3 rounded-[10px] px-3 h-11 font-semibold ${active(i.href) ? "bg-ink text-steel" : "text-ink-2 hover:bg-steel-2"}`}>
              <i.icon />
              <span className="flex-1">{i.label}</span>
              {!!i.badge && <span className={`min-w-6 h-6 px-1.5 rounded-full grid place-items-center text-xs font-bold ${active(i.href) ? "bg-orange text-white" : "bg-orange text-white"}`}>{i.badge}</span>}
            </Link>
          ))}
        </nav>
        <div className="mt-auto px-2">
          <p className="font-semibold">{p.userName}</p>
          <p className="text-sm text-ink-3">{ROLE_LABELS[p.role]}</p>
          <div className="mt-3 flex gap-4 text-sm text-ink-2">
            <form action={signOut}><button className="underline underline-offset-4">Sign out</button></form>
            <Link href="/account/password" className="underline underline-offset-4">Change password</Link>
          </div>
        </div>
      </aside>

      {/* mobile top bar */}
      <header className="lg:hidden sticky top-0 z-30 bg-steel/95 backdrop-blur border-b border-line px-4 h-14 flex items-center gap-3">
        <Link href="/" aria-label="Today"><Mark /></Link>
        <OrgName {...p} className="flex-1 min-w-0" />
        {p.canReceive && <Link href="/receive" className="text-ink-2 p-2" aria-label="Deliveries"><IconBox /></Link>}
        <Link href="/notifications" className="relative p-2" aria-label={`Alerts, ${p.unread} unread`}>
          <IconBell />
          {p.unread > 0 && <span className="absolute top-0.5 right-0.5 min-w-5 h-5 px-1 rounded-full bg-orange text-white text-[11px] font-bold grid place-items-center">{p.unread}</span>}
        </Link>
        <details className="relative">
          <summary className="list-none p-2 cursor-pointer" aria-label="Menu"><IconMenu /></summary>
          <div className="absolute right-0 mt-2 w-56 rounded-tile bg-white shadow-[0_12px_32px_-8px_rgba(14,13,11,.35)] border border-line p-2">
            <p className="px-2 pt-1 font-semibold">{p.userName}</p>
            <p className="px-2 pb-2 text-sm text-ink-3">{ROLE_LABELS[p.role]}</p>
            {p.isManagement && <Link href="/settings" className="block rounded-md px-2 py-2 hover:bg-steel">Settings</Link>}
            <Link href="/account/password" className="block rounded-md px-2 py-2 hover:bg-steel">Change password</Link>
            <form action={signOut}><button className="w-full text-left rounded-md px-2 py-2 hover:bg-steel">Sign out</button></form>
          </div>
        </details>
      </header>

      {/* mobile bottom bar */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-plate border-t border-line grid pb-[env(safe-area-inset-bottom)]"
        style={{ gridTemplateColumns: `repeat(${mobile.length}, 1fr)` }} aria-label="Main">
        {mobile.map((i) => (
          <Link key={i.href} href={i.href} aria-current={active(i.href) ? "page" : undefined}
            className={`relative flex flex-col items-center justify-center gap-0.5 h-16 text-[12px] font-semibold ${active(i.href) ? "text-ink" : "text-ink-3"}`}>
            {active(i.href) && <span className="absolute top-0 inset-x-6 h-[3px] rounded-b bg-orange" />}
            <i.icon />
            {i.label}
            {!!i.badge && <span className="absolute top-2 left-1/2 ml-2 min-w-5 h-5 px-1 rounded-full bg-orange text-white text-[11px] font-bold grid place-items-center">{i.badge}</span>}
          </Link>
        ))}
      </nav>
    </>
  );
}

function OrgName({ orgName, orgs, orgId, className = "" }: Props & { className?: string }) {
  if (orgs.length < 2) return <p className={`truncate font-semibold text-ink-2 ${className}`}>{orgName}</p>;
  return (
    <form action={switchOrg} className={className}>
      <label className="sr-only" htmlFor="org">Organisation</label>
      <select id="org" name="org" defaultValue={orgId} onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="w-full bg-transparent font-semibold text-ink-2 truncate">
        {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </form>
  );
}

const svg = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
function Mark() {
  return (<svg width="26" height="26" viewBox="0 0 64 64" aria-hidden><rect width="64" height="64" rx="14" fill="#0e0d0b" /><rect x="14" y="18" width="36" height="5" rx="1.5" fill="#e6e9e8" /><rect x="14" y="30" width="36" height="5" rx="1.5" fill="#e6e9e8" /><rect x="14" y="42" width="36" height="5" rx="1.5" fill="#eb450d" /></svg>);
}
function IconHome() { return <svg {...svg}><path d="M4 11 12 4l8 7v9H4z" /><path d="M10 20v-6h4v6" /></svg>; }
function IconPulse() { return <svg {...svg}><path d="M3 12h4l2-6 4 12 2-6h6" /></svg>; }
function IconShelf() { return <svg {...svg}><path d="M4 5h16M4 12h16M4 19h16" /><path d="M7 5v3M12 12v3M16 19v-3" /></svg>; }
function IconCheck() { return <svg {...svg}><rect x="4" y="4" width="16" height="16" rx="3" /><path d="m8.5 12 2.5 2.5 4.5-5" /></svg>; }
function IconBox() { return <svg {...svg}><path d="M3 8l9-5 9 5v8l-9 5-9-5z" /><path d="M3 8l9 5 9-5M12 13v8" /></svg>; }
function IconBell() { return <svg {...svg}><path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4z" /><path d="M10 21h4" /></svg>; }
function IconCog() { return <svg {...svg}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></svg>; }
function IconMenu() { return <svg {...svg}><path d="M4 7h16M4 12h16M4 17h16" /></svg>; }
