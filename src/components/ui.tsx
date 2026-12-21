import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

type Size = "sm" | "md" | "lg";
type Tone = "primary" | "ink" | "quiet" | "danger" | "outline";

const tone: Record<Tone, string> = {
  primary: "bg-orange text-white hover:bg-[#d43b07] disabled:bg-orange/50",
  ink: "bg-ink text-steel hover:bg-[#2a2926] disabled:bg-ink/40",
  quiet: "bg-transparent text-ink hover:bg-steel-2",
  danger: "bg-short text-white hover:bg-[#861a0c]",
  outline: "border border-line-2 bg-plate text-ink hover:bg-white",
};
const size: Record<Size, string> = {
  sm: "h-9 px-3 text-sm rounded-[8px]",
  md: "h-11 px-4 rounded-[10px]",
  lg: "h-14 px-6 text-lg rounded-[12px]",
};

export function Button({ tone: t = "primary", size: s = "md", className = "", ...rest }: ComponentProps<"button"> & { tone?: Tone; size?: Size }) {
  return <button {...rest} className={`inline-flex items-center justify-center gap-2 font-semibold transition-colors disabled:cursor-not-allowed ${tone[t]} ${size[s]} ${className}`} />;
}

export function ButtonLink({ tone: t = "primary", size: s = "md", className = "", ...rest }: ComponentProps<typeof Link> & { tone?: Tone; size?: Size }) {
  return <Link {...rest} className={`inline-flex items-center justify-center gap-2 font-semibold transition-colors ${tone[t]} ${size[s]} ${className}`} />;
}

export function Field({ label, hint, className = "", ...rest }: ComponentProps<"input"> & { label: string; hint?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="t-label text-ink-2">{label}</span>
      <input {...rest} className="mt-1.5 block w-full h-12 rounded-[10px] border border-line-2 bg-plate px-3.5 text-base outline-none focus:border-ink focus:bg-white" />
      {hint && <span className="mt-1 block text-sm text-ink-3">{hint}</span>}
    </label>
  );
}

export function SelectField({ label, children, className = "", ...rest }: ComponentProps<"select"> & { label: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="t-label text-ink-2">{label}</span>
      <select {...rest} className="mt-1.5 block w-full h-12 rounded-[10px] border border-line-2 bg-plate px-3 text-base outline-none focus:border-ink">
        {children}
      </select>
    </label>
  );
}

const chipTone = {
  neutral: "bg-steel-2 text-ink-2",
  short: "bg-short-wash text-short",
  surplus: "bg-surplus-wash text-surplus",
  hold: "bg-hold-wash text-hold",
  ok: "bg-ok-wash text-ok",
  live: "bg-orange-wash text-orange-deep",
  ink: "bg-ink text-steel",
} as const;
export type ChipTone = keyof typeof chipTone;

export function Chip({ tone: t = "neutral", children, className = "" }: { tone?: ChipTone; children: ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.8125rem] font-semibold whitespace-nowrap ${chipTone[t]} ${className}`}>{children}</span>;
}

export function PageHead({ title, sub, action }: { title: string; sub?: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 pb-6">
      <div>
        <h1 className="t-shout text-[2.75rem] sm:text-6xl">{title}</h1>
        {sub && <p className="mt-2 text-ink-2 max-w-2xl">{sub}</p>}
      </div>
      {action}
    </header>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-tile border border-dashed border-line-2 px-6 py-10 text-center">
      <p className="t-title text-xl">{title}</p>
      {children && <div className="mt-2 text-ink-2">{children}</div>}
    </div>
  );
}

/** A labelled figure. Used sparingly on dashboards. */
export function Figure({ label, value, note, tone: t }: { label: string; value: ReactNode; note?: ReactNode; tone?: "short" | "surplus" | "hold" }) {
  const c = t === "short" ? "text-short" : t === "surplus" ? "text-surplus" : t === "hold" ? "text-hold" : "text-ink";
  return (
    <div>
      <p className="t-label text-ink-3">{label}</p>
      <p className={`t-num mt-1 text-3xl ${c}`}>{value}</p>
      {note && <p className="mt-0.5 text-sm text-ink-3">{note}</p>}
    </div>
  );
}
