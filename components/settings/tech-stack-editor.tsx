"use client";

import { useMemo, useState, useTransition } from "react";
import { Plus, Search, X } from "lucide-react";
import { toast } from "sonner";
import { saveTechStack, type StackEntry } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TECH_CATEGORIES, TECH_CATEGORY_LABELS, type TechCategory } from "@/lib/domain";
import { TECHNOLOGIES, slugifyTechnology, type TechGroup } from "@/lib/matching/dictionary";
import { cn } from "@/lib/utils";

const GROUP_LABELS: Record<TechGroup, string> = {
  language: "Languages",
  frontend: "Frontend",
  backend: "Backend",
  mobile: "Mobile",
  database: "Databases",
  cloud: "Cloud",
  devops: "DevOps",
  testing: "Testing",
  data: "Data",
  tooling: "Tooling",
};

const CATEGORY_STYLE: Record<TechCategory, string> = {
  core: "bg-brand text-white",
  secondary: "bg-brand-wash text-brand-ink",
  learning: "bg-amber-wash text-amber-ink",
  excluded: "bg-destructive/10 text-destructive",
};

const CATEGORY_HELP: Record<TechCategory, string> = {
  core: "What you'd lead with. Two core matches make a job highly relevant.",
  secondary: "Solid working knowledge.",
  learning: "Counts as partial overlap, never as missing.",
  excluded: "Jobs that require these are moved down a category.",
};

export function TechStackEditor({
  initial,
  completeOnboarding,
}: {
  initial: StackEntry[];
  completeOnboarding?: boolean;
}) {
  const [stack, setStack] = useState<Map<string, StackEntry>>(() => new Map(initial.map((e) => [e.slug, e])));
  const [query, setQuery] = useState("");
  const [customName, setCustomName] = useState("");
  const [customAliases, setCustomAliases] = useState("");
  const [pending, start] = useTransition();
  const [dirty, setDirty] = useState(false);

  const set = (slug: string, category: TechCategory | null, extra?: Partial<StackEntry>) => {
    setDirty(true);
    setStack((prev) => {
      const next = new Map(prev);
      if (!category) next.delete(slug);
      else next.set(slug, { ...prev.get(slug), ...extra, slug, category });
      return next;
    });
  };

  const known = useMemo(() => new Set(TECHNOLOGIES.map((t) => t.slug)), []);
  const customs = [...stack.values()].filter((e) => !known.has(e.slug));
  const q = query.trim().toLowerCase();
  const visible = TECHNOLOGIES.filter(
    (t) => !q || t.label.toLowerCase().includes(q) || t.patterns.some((p) => p.aliases.some((a) => a.toLowerCase().includes(q))),
  );
  const groups = (Object.keys(GROUP_LABELS) as TechGroup[])
    .map((g) => ({ g, items: visible.filter((t) => t.group === g) }))
    .filter((x) => x.items.length);

  const addCustom = () => {
    const name = customName.trim();
    const slug = slugifyTechnology(name);
    if (!slug) return;
    if (known.has(slug)) {
      toast.info(`${name} is already in the list`);
      setQuery(name);
      return;
    }
    set(slug, "learning", {
      customLabel: name,
      customAliases: customAliases.split(",").map((a) => a.trim()).filter(Boolean),
    });
    setCustomName("");
    setCustomAliases("");
  };

  const save = () =>
    start(async () => {
      const r = await saveTechStack([...stack.values()], { completeOnboarding });
      if (r?.error) toast.error(r.error);
      if (r?.ok) {
        setDirty(false);
        toast.success(r.message ?? "Saved");
      }
    });

  const counts = TECH_CATEGORIES.map((c) => [c, [...stack.values()].filter((e) => e.category === c)] as const);

  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {counts.map(([c, entries]) => (
          <div key={c} className="rounded-lg border border-border bg-card p-4">
            <p className="text-sm font-medium">
              {TECH_CATEGORY_LABELS[c]} <span className="text-muted-foreground tabular">· {entries.length}</span>
            </p>
            <p className="mt-0.5 mb-3 text-xs text-muted-foreground">{CATEGORY_HELP[c]}</p>
            <div className="flex flex-wrap gap-1.5">
              {entries.length === 0 && <span className="text-xs text-muted-foreground">None</span>}
              {entries.map((e) => (
                <button
                  key={e.slug}
                  type="button"
                  onClick={() => set(e.slug, null)}
                  className={cn("inline-flex h-6 items-center gap-1 rounded px-2 text-xs", CATEGORY_STYLE[c])}
                  title="Remove"
                >
                  {e.customLabel ?? TECHNOLOGIES.find((t) => t.slug === e.slug)?.label ?? e.slug}
                  <X className="size-3 opacity-70" aria-hidden />
                  <span className="sr-only">Remove</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-4">
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a technology"
            aria-label="Find a technology"
            className="h-9 bg-card pl-8"
          />
        </div>

        <div className="space-y-6">
          {groups.map(({ g, items }) => (
            <section key={g}>
              <h3 className="mb-1 font-sans text-sm font-medium text-muted-foreground">{GROUP_LABELS[g]}</h3>
              <ul className="divide-y divide-border border-y border-border">
                {items.map((t) => {
                  const current = stack.get(t.slug)?.category ?? null;
                  return (
                    <li key={t.slug} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                      <span className="text-sm">{t.label}</span>
                      <div role="radiogroup" aria-label={`${t.label} category`} className="flex gap-1">
                        {TECH_CATEGORIES.map((c) => (
                          <button
                            key={c}
                            type="button"
                            role="radio"
                            aria-checked={current === c}
                            onClick={() => set(t.slug, current === c ? null : c)}
                            className={cn(
                              "h-7 rounded px-2.5 text-xs transition-colors",
                              current === c ? CATEGORY_STYLE[c] : "text-muted-foreground hover:bg-muted hover:text-foreground",
                            )}
                          >
                            {TECH_CATEGORY_LABELS[c]}
                          </button>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {groups.length === 0 && <p className="text-sm text-muted-foreground">Nothing matches “{query}”. Add it as a custom technology below.</p>}
        </div>
      </div>

      <section className="space-y-3 rounded-lg border border-border bg-card p-4">
        <h3 className="font-sans text-sm font-medium">Custom technology</h3>
        <p className="text-xs text-muted-foreground">
          For anything not listed. Add the spellings postings use as aliases. Custom entries start as Learning; change it
          above once added.
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <Input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="Name, e.g. htmx" aria-label="Technology name" className="h-9 w-48 bg-background" />
          <Input value={customAliases} onChange={(e) => setCustomAliases(e.target.value)} placeholder="Aliases, comma separated" aria-label="Aliases" className="h-9 w-64 bg-background" />
          <Button type="button" variant="outline" className="h-9" onClick={addCustom} disabled={!customName.trim()}>
            <Plus /> Add
          </Button>
        </div>
        {customs.length > 0 && (
          <ul className="flex flex-wrap gap-2 pt-1">
            {customs.map((e) => (
              <li key={e.slug} className="flex items-center gap-1 text-xs">
                <span className="font-medium">{e.customLabel ?? e.slug}</span>
                {e.customAliases?.length ? <span className="text-muted-foreground">({e.customAliases.join(", ")})</span> : null}
                {/* ux-lint-disable-next-line select-without-label */}
                <select
                  aria-label={`${e.customLabel ?? e.slug} category`}
                  value={e.category}
                  onChange={(ev) => set(e.slug, ev.target.value as TechCategory)}
                  className="h-6 rounded border border-input bg-background px-1 text-xs"
                >
                  {TECH_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {TECH_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="sticky bottom-0 -mx-5 flex items-center gap-3 border-t border-border bg-background/95 px-5 py-4 backdrop-blur lg:-mx-10 lg:px-10">
        <Button size="lg" onClick={save} disabled={pending || (!dirty && !completeOnboarding)}>
          {pending ? "Saving and re-matching…" : completeOnboarding ? "Finish setup" : "Save stack"}
        </Button>
        {dirty && !pending && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
      </div>
    </div>
  );
}
