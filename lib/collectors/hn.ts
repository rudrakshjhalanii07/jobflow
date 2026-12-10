import { z } from "zod";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { parsePost, postToJob, postToLead, type HnPost } from "@/lib/discovery/hn";
import type { CompanyLead } from "@/lib/discovery/types";
import { getJson, parseConfig } from "./http";
import { CollectorError, type SourceAdapter } from "./types";

/**
 * Hacker News hiring posts through the public Algolia HN API (no key):
 * - the latest monthly "Ask HN: Who is hiring?" thread by `whoishiring`
 *   (each top-level comment is one company's post);
 * - HN job stories (YC companies) from the last `jobStoryDays` days.
 *
 * `source_configs.config`: {} or { "jobStoryDays"?: 31 }. Every post becomes
 * a job (source `hn`) and a company lead for the resolver.
 */
export const hnConfigSchema = z.object({
  jobStoryDays: z.number().int().min(1).max(90).default(31),
});

const API = "https://hn.algolia.com/api/v1";

const searchSchema = z.object({
  hits: z.array(
    z
      .object({
        objectID: z.string(),
        title: z.string().nullish(),
        url: z.string().nullish(),
        created_at: z.string(),
        story_text: z.string().nullish(),
        author: z.string().nullish(),
      })
      .loose(),
  ),
});

type Item = { id: number; author?: string | null; created_at: string; text?: string | null; children?: Item[] };
const itemSchema: z.ZodType<Item> = z.lazy(() =>
  z
    .object({
      id: z.number(),
      author: z.string().nullish(),
      created_at: z.string(),
      text: z.string().nullish(),
      children: z.array(itemSchema).optional(),
    })
    .loose(),
);

/** The newest "Who is hiring?" thread. */
async function latestThread(ctx: Parameters<SourceAdapter["collect"]>[1]) {
  const body = await getJson(`${API}/search_by_date?tags=story,author_whoishiring&hitsPerPage=10`, ctx, "HN search is unavailable");
  const parsed = searchSchema.safeParse(body);
  if (!parsed.success) throw new CollectorError("HN search answered in an unexpected shape");
  const hit = parsed.data.hits.find((h) => /who is hiring\?/i.test(h.title ?? ""));
  if (!hit) throw new CollectorError('No "Who is hiring?" thread found');
  return { id: Number(hit.objectID), title: hit.title ?? "" };
}

export async function fetchHnPosts(ctx: Parameters<SourceAdapter["collect"]>[1], jobStoryDays = 31): Promise<{ posts: HnPost[]; thread: string }> {
  const thread = await latestThread(ctx);
  const tree = itemSchema.safeParse(await getJson(`${API}/items/${thread.id}`, ctx, "HN thread not found"));
  if (!tree.success) throw new CollectorError("HN thread answered in an unexpected shape");

  const posts: HnPost[] = (tree.data.children ?? [])
    .filter((c) => c.text)
    .map((c) => ({ id: c.id, author: c.author ?? null, createdAt: c.created_at, html: c.text!, kind: "whoishiring" as const }));

  const since = Math.floor(Date.now() / 1000) - jobStoryDays * 86_400;
  const stories = searchSchema.safeParse(
    await getJson(`${API}/search_by_date?tags=job&hitsPerPage=200&numericFilters=created_at_i>${since}`, ctx, "HN search is unavailable"),
  );
  if (stories.success) {
    for (const h of stories.data.hits) {
      posts.push({
        id: Number(h.objectID),
        author: h.author ?? null,
        createdAt: h.created_at,
        html: h.story_text ?? "",
        title: h.title ?? "",
        url: h.url ?? null,
        kind: "job_story",
      });
    }
  }
  return { posts, thread: thread.title };
}

export const hn: SourceAdapter = {
  type: "hn",
  checkConfig(raw) {
    parseConfig(hnConfigSchema, raw ?? {}, "HN");
  },
  async collect(raw, ctx) {
    const config = parseConfig(hnConfigSchema, raw ?? {}, "HN");
    const { posts } = await fetchHnPosts(ctx, config.jobStoryDays);
    const jobs: NormalizedJobInput[] = [];
    const leads: CompanyLead[] = [];
    const problems: string[] = [];
    let skipped = 0;
    for (const post of posts) {
      const parsed = parsePost(post);
      if (!parsed) {
        skipped++;
        continue;
      }
      jobs.push(postToJob(post, parsed));
      leads.push(postToLead(post, parsed));
    }
    // Posts outside the thread's "Company | Role | Location" format are not
    // job posts (replies, meta comments); they are counted, not errors.
    if (skipped > 0) console.log(`[hn] ${skipped} posts not in the hiring format were skipped`);
    return { jobs, problems, leads };
  },
};
