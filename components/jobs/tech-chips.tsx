import { techLabel } from "@/lib/matching/dictionary";
import { cn } from "@/lib/utils";

export type ChipKind = "core" | "secondary" | "learning" | "missing" | "excluded" | "other";

const STYLE: Record<ChipKind, string> = {
  core: "bg-brand-wash text-brand-ink",
  secondary: "bg-brand-wash/60 text-brand-ink",
  learning: "bg-amber-wash text-amber-ink",
  missing: "border border-dashed border-border text-muted-foreground",
  excluded: "bg-destructive/10 text-destructive line-through decoration-destructive/40",
  other: "bg-secondary text-secondary-foreground",
};

export function TechChip({ slug, kind, optional }: { slug: string; kind: ChipKind; optional?: boolean }) {
  return (
    <span
      className={cn("inline-flex h-6 items-center rounded px-2 text-xs", STYLE[kind])}
      title={optional ? "Nice to have" : undefined}
    >
      {techLabel(slug)}
      {optional && <span className="ml-1 opacity-70">·opt</span>}
    </span>
  );
}

/** Classify each detected technology for display, matched ones first. */
export function chipsFor(
  match:
    | {
        matched_core: string[];
        matched_secondary: string[];
        matched_learning: string[];
        missing: string[];
        excluded_hits: string[];
      }
    | null
    | undefined,
  technologies: { tech_slug: string; optional: boolean }[],
): { slug: string; kind: ChipKind; optional: boolean }[] {
  const kindOf = (slug: string): ChipKind => {
    if (!match) return "other";
    if (match.matched_core.includes(slug)) return "core";
    if (match.matched_secondary.includes(slug)) return "secondary";
    if (match.matched_learning.includes(slug)) return "learning";
    if (match.excluded_hits.includes(slug)) return "excluded";
    if (match.missing.includes(slug)) return "missing";
    return "other";
  };
  const order: ChipKind[] = ["core", "secondary", "learning", "excluded", "missing", "other"];
  return technologies
    .map((t) => ({ slug: t.tech_slug, kind: kindOf(t.tech_slug), optional: t.optional }))
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}
