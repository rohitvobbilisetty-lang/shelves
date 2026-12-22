// Formatting shared by server and client components.

export const CURRENCIES = [
  { code: "INR", label: "Indian rupee", locale: "en-IN" },
  { code: "USD", label: "US dollar", locale: "en-US" },
  { code: "EUR", label: "Euro", locale: "en-IE" },
  { code: "GBP", label: "British pound", locale: "en-GB" },
  { code: "AED", label: "UAE dirham", locale: "en-AE" },
  { code: "SGD", label: "Singapore dollar", locale: "en-SG" },
  { code: "AUD", label: "Australian dollar", locale: "en-AU" },
  { code: "LKR", label: "Sri Lankan rupee", locale: "en-LK" },
  { code: "THB", label: "Thai baht", locale: "en-TH" },
  { code: "JPY", label: "Japanese yen", locale: "ja-JP" },
] as const;

/** Time zones offered when creating a café; licence dates and "today" follow the café's own clock. */
export const TIMEZONES = [
  ["Asia/Kolkata", "India"], ["Asia/Dubai", "UAE"], ["Asia/Colombo", "Sri Lanka"], ["Asia/Singapore", "Singapore"],
  ["Asia/Bangkok", "Thailand"], ["Asia/Tokyo", "Japan"], ["Australia/Sydney", "Sydney"], ["Europe/London", "UK"],
  ["Europe/Paris", "Central Europe"], ["America/New_York", "US Eastern"], ["America/Los_Angeles", "US Pacific"],
] as const;

export interface MoneyFormat { currency: string; locale: string }

export function money(value: number | string | null | undefined, f: MoneyFormat, opts: { compact?: boolean; sign?: boolean; decimals?: number } = {}) {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  const fmt = new Intl.NumberFormat(f.locale, {
    style: "currency", currency: f.currency,
    notation: opts.compact && Math.abs(n) >= 100000 ? "compact" : "standard",
    maximumFractionDigits: opts.decimals ?? (opts.compact ? (Math.abs(n) >= 100000 ? 1 : 0) : Math.abs(n) >= 100 ? 0 : 2),
    minimumFractionDigits: 0,
    signDisplay: opts.sign ? "exceptZero" : "auto",
  });
  return fmt.format(n);
}

export function qty(value: number | string | null | undefined, unit?: string | null, locale = "en-IN") {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  const s = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(n);
  return unit ? `${s} ${unit}` : s;
}

export function signedQty(value: number | null | undefined, unit?: string | null, locale = "en-IN") {
  if (value === null || value === undefined) return "—";
  const n = Number(value);
  const s = new Intl.NumberFormat(locale, { maximumFractionDigits: 3, signDisplay: "exceptZero" }).format(n);
  return unit ? `${s} ${unit}` : s;
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
export function ago(iso: string | Date | null | undefined, now = Date.now()) {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  const s = Math.round((t - now) / 1000);
  const a = Math.abs(s);
  if (a < 60) return "just now";
  if (a < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (a < 86400) return rtf.format(Math.round(s / 3600), "hour");
  if (a < 86400 * 30) return rtf.format(Math.round(s / 86400), "day");
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export function dateTime(iso: string | null | undefined, tz = "Asia/Kolkata") {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: tz });
}

export function dateOnly(iso: string | null | undefined, tz = "Asia/Kolkata") {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: tz });
}

export const REASONS = [
  { value: "breakage", label: "Breakage" },
  { value: "accidental_damage", label: "Accidental damage" },
  { value: "spoilage", label: "Spoilage" },
  { value: "expired", label: "Expired" },
  { value: "spillage", label: "Spillage" },
  { value: "preparation_wastage", label: "Prep wastage" },
  { value: "staff_consumption", label: "Staff meal / drink" },
  { value: "missing_inventory", label: "Missing" },
  { value: "equipment_malfunction", label: "Equipment fault" },
  { value: "other", label: "Other" },
] as const;
export const reasonLabel = (r: string) => REASONS.find((x) => x.value === r)?.label ?? r;

export const MOVEMENT_LABEL: Record<string, string> = {
  opening_balance: "Opening balance",
  purchase_received: "Received against order",
  direct_purchase_received: "Received",
  department_transfer: "Department transfer",
  outlet_transfer: "Outlet transfer",
  consumption: "Consumption",
  wastage: "Wastage",
  breakage: "Breakage",
  supplier_return: "Returned to supplier",
  count_adjustment: "Count adjustment",
  correction: "Correction",
};
