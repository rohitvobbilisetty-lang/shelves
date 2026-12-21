"use client";
import { useMemo, useRef, useState } from "react";
import { money, type MoneyFormat } from "@/lib/format";

type Point = { day: string; value: number; purchases: number; wastage: number };

/**
 * Two stacked charts sharing one x-axis (never a dual y-axis):
 *  1. stock value at day end (line)
 *  2. goods in (purchases, up) vs goods lost (reported wastage, down) per day
 * One crosshair drives both and the tooltip lists every series at that day.
 */
export function TrendChart({ series, mf }: { series: Point[]; mf: MoneyFormat }) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const W = 640, H1 = 150, H2 = 110, GAP = 28, L = 8, R = 8, T = 10;
  const pts = useMemo(() => series.map((p) => ({ ...p, value: Number(p.value), purchases: Number(p.purchases), wastage: Number(p.wastage) })), [series]);
  if (!pts.length) return null;
  const n = pts.length;
  const x = (i: number) => L + (i * (W - L - R)) / Math.max(1, n - 1);
  const vMax = Math.max(...pts.map((p) => p.value)) * 1.08, vMin = Math.min(...pts.map((p) => p.value)) * 0.9;
  const y1 = (v: number) => T + H1 - ((v - vMin) / (vMax - vMin || 1)) * H1;
  const flowMax = Math.max(1, ...pts.map((p) => Math.max(p.purchases, p.wastage)));
  const base2 = T + H1 + GAP + H2 * 0.62;
  const yUp = (v: number) => base2 - (v / flowMax) * H2 * 0.6;
  const yDown = (v: number) => base2 + (v / flowMax) * H2 * 0.36;
  const bw = Math.max(3, (W - L - R) / n - 4);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y1(p.value).toFixed(1)}`).join("");
  const area = `${line}L${x(n - 1)},${T + H1}L${x(0)},${T + H1}Z`;

  const onMove = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(n - 1, Math.round(((px - L) / (W - L - R)) * (n - 1)))));
  };
  const h = hover !== null ? pts[hover] : null;
  const fmtDay = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const last = pts[n - 1];

  return (
    <figure className="mt-4">
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2" aria-hidden>
        <span className="flex items-center gap-2"><span className="inline-block w-4 h-[2px] bg-ink" />Stock value</span>
        <span className="flex items-center gap-2"><span className="inline-block w-3 h-3 rounded-[2px] bg-surplus" />Received</span>
        <span className="flex items-center gap-2"><span className="inline-block w-3 h-3 rounded-[2px] bg-short" />Reported as lost</span>
      </div>
      <div className="relative mt-3">
        <svg ref={ref} viewBox={`0 0 ${W} ${T + H1 + GAP + H2 + 22}`} className="w-full touch-none" role="img"
          aria-label={`Stock value ${money(last.value, mf)} today. Daily deliveries and losses over ${n} days.`}
          onPointerMove={onMove} onPointerLeave={() => setHover(null)} onPointerDown={onMove}>
          {/* stock value */}
          <path d={area} fill="#0e0d0b" opacity={0.06} />
          <path d={line} fill="none" stroke="#0e0d0b" strokeWidth={2} strokeLinejoin="round" />
          <line x1={L} x2={W - R} y1={T + H1} y2={T + H1} stroke="#c4cbc8" />
          <text x={W - R} y={y1(last.value) - 8} textAnchor="end" className="fill-ink text-[12px] font-semibold">{money(last.value, mf, { compact: true })}</text>
          {/* flows */}
          <line x1={L} x2={W - R} y1={base2} y2={base2} stroke="#a9b1ae" />
          {pts.map((p, i) => (
            <g key={p.day} opacity={hover === null || hover === i ? 1 : 0.45}>
              {p.purchases > 0 && <rect x={x(i) - bw / 2} y={yUp(p.purchases)} width={bw} height={Math.max(1, base2 - 1 - yUp(p.purchases))} rx={2} fill="#1c64a8" />}
              {p.wastage > 0 && <rect x={x(i) - bw / 2} y={base2 + 1} width={bw} height={Math.max(2, yDown(p.wastage) - base2)} rx={2} fill="#a3200f" />}
            </g>
          ))}
          <text x={L} y={T + H1 + GAP + H2 + 18} className="fill-ink-3 text-[12px]">{fmtDay(pts[0].day)}</text>
          <text x={W - R} y={T + H1 + GAP + H2 + 18} textAnchor="end" className="fill-ink-3 text-[12px]">Today</text>
          {h && hover !== null && (
            <>
              <line x1={x(hover)} x2={x(hover)} y1={T} y2={T + H1 + GAP + H2} stroke="#0e0d0b" strokeWidth={1} opacity={0.5} />
              <circle cx={x(hover)} cy={y1(h.value)} r={4.5} fill="#0e0d0b" stroke="#e6e9e8" strokeWidth={2} />
            </>
          )}
        </svg>
        {h && hover !== null && (
          <div className="pointer-events-none absolute top-0 rounded-[10px] bg-ink text-steel px-3 py-2 text-sm shadow-lg"
            style={{ left: `clamp(0px, calc(${(x(hover) / W) * 100}% - 80px), calc(100% - 170px))` }}>
            <p className="text-steel/70">{fmtDay(h.day)}</p>
            <p><b className="t-num">{money(h.value, mf)}</b> <span className="text-steel/70">stock</span></p>
            <p><b className="t-num">{money(h.purchases, mf)}</b> <span className="text-steel/70">received</span></p>
            <p><b className="t-num">{money(h.wastage, mf)}</b> <span className="text-steel/70">lost</span></p>
          </div>
        )}
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-ink-2">Show as table</summary>
        <table className="mt-2 w-full text-right">
          <thead className="text-ink-3"><tr><th className="text-left font-medium">Day</th><th className="font-medium">Stock</th><th className="font-medium">Received</th><th className="font-medium">Lost</th></tr></thead>
          <tbody>{pts.map((p) => <tr key={p.day} className="border-t border-line"><td className="text-left py-1">{fmtDay(p.day)}</td><td>{money(p.value, mf)}</td><td>{money(p.purchases, mf)}</td><td>{money(p.wastage, mf)}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
