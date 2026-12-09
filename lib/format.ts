import { EMPLOYMENT_LABELS, WORKPLACE_LABELS, isOneOf, EMPLOYMENT_TYPES, WORKPLACE_TYPES } from "@/lib/domain";

export function formatSalary(job: {
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: string | null;
}): string | null {
  const { salary_min: min, salary_max: max, salary_currency: cur, salary_period: period } = job;
  if (min == null && max == null) return null;
  const fmt = (n: number) => {
    try {
      return new Intl.NumberFormat("en", {
        style: cur ? "currency" : "decimal",
        currency: cur ?? undefined,
        notation: n >= 100_000 ? "compact" : "standard",
        maximumFractionDigits: n >= 100_000 ? 1 : 0,
      }).format(n);
    } catch {
      return `${cur ?? ""} ${n.toLocaleString("en")}`.trim();
    }
  };
  const range = min != null && max != null && min !== max ? `${fmt(min)}–${fmt(max)}` : fmt((min ?? max)!);
  return period ? `${range} / ${period}` : range;
}

export function formatExperience(min: number | null, max: number | null): string | null {
  if (min == null && max == null) return null;
  if (min != null && max != null) return min === max ? `${min} yrs` : `${min}–${max} yrs`;
  if (min != null) return `${min}+ yrs`;
  return `up to ${max} yrs`;
}

export function workplaceLabel(v: string | null) {
  return isOneOf(WORKPLACE_TYPES, v) ? WORKPLACE_LABELS[v] : null;
}

export function employmentLabel(v: string | null) {
  return isOneOf(EMPLOYMENT_TYPES, v) ? EMPLOYMENT_LABELS[v] : null;
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export function relativeDate(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null;
  const diff = new Date(iso).getTime() - now;
  const days = Math.round(diff / 86_400_000);
  if (Math.abs(days) < 1) {
    const hours = Math.round(diff / 3_600_000);
    return Math.abs(hours) < 1 ? "just now" : rtf.format(hours, "hour");
  }
  if (Math.abs(days) < 30) return rtf.format(days, "day");
  return new Date(iso).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" });
}

export function absoluteDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString("en", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Workplace label, unless the location already says it ("Remote, India" + Remote). */
export function workplaceUnlessInLocation(workplace: string | null, location: string | null) {
  const label = workplaceLabel(workplace);
  if (!label || !location) return label;
  return location.toLowerCase().includes(label.toLowerCase().replace("-", "")) ||
    location.toLowerCase().includes(label.toLowerCase())
    ? null
    : label;
}
