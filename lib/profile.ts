import "server-only";
import type { StackEntry } from "@/app/(app)/settings/actions";
import { isOneOf, TECH_CATEGORIES } from "@/lib/domain";
import type { ServerSupabase } from "@/lib/supabase/server";

export async function loadStack(supabase: ServerSupabase, userId: string): Promise<StackEntry[]> {
  const { data, error } = await supabase
    .from("profile_technologies")
    .select("tech_slug, category, custom_label, custom_aliases")
    .eq("user_id", userId)
    .order("tech_slug");
  if (error) throw new Error(`Could not load your stack: ${error.message}`);
  return (data ?? [])
    .filter((r) => isOneOf(TECH_CATEGORIES, r.category))
    .map((r) => ({
      slug: r.tech_slug,
      category: r.category as StackEntry["category"],
      customLabel: r.custom_label,
      customAliases: r.custom_aliases,
    }));
}
