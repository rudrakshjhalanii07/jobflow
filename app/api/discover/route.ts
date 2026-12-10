import { after } from "next/server";
import { z } from "zod";
import { collectAll } from "@/lib/collectors/collect";
import { discoverForUser } from "@/lib/discovery/run";
import { ingestEnv } from "@/lib/env";
import { isAuthorized } from "@/lib/ingestion/webhook";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;
/** Discovery stops starting new leads here; collection of new boards uses what is left. */
const DISCOVER_BUDGET_MS = 180_000;
const TOTAL_BUDGET_MS = 250_000;

const requestSchema = z.object({
  trigger: z.enum(["schedule", "manual"]).default("manual"),
  /** Leads to resolve in this run; the rest wait for the next one. */
  leadLimit: z.number().int().min(1).max(500).default(120),
  wait: z.boolean().default(false),
});

/**
 * POST /api/discover: one automated discovery pass for the owner (HN hiring
 * posts -> company leads -> verified ATS boards), then a collection of the
 * boards it activated. `pg_cron` calls it daily (discovery migration).
 * Authenticated like /api/collect. Answers 202 and works in the background
 * unless `wait` is set.
 */
export async function POST(request: Request) {
  const started = Date.now();
  const config = ingestEnv();
  if (!config.ok) return Response.json({ error: "Discovery is not configured on this deployment." }, { status: 503 });
  const { env } = config;
  if (!isAuthorized(request.headers.get("authorization"), env.INGEST_WEBHOOK_SECRET)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  }

  let body: unknown = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      return Response.json({ error: "Body must be JSON." }, { status: 400 });
    }
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid request.", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, { status: 400 });
  }
  const { leadLimit, wait } = parsed.data;
  const supabase = createAdminClient(env.SUPABASE_SECRET_KEY);

  const run = async () => {
    const discovery = await discoverForUser(supabase, env.JOBFLOW_OWNER_USER_ID, { deadline: started + DISCOVER_BUDGET_MS, leadLimit });
    // Newly active boards have no next_run_at, so they are due now.
    const collected = await collectAll(supabase, env.JOBFLOW_OWNER_USER_ID, { trigger: "schedule", deadline: started + TOTAL_BUDGET_MS });
    return { discovery, collected };
  };

  if (wait) {
    try {
      return Response.json(await run());
    } catch (e) {
      console.error("[discover]", e);
      return Response.json({ error: "Discovery failed." }, { status: 500 });
    }
  }
  after(async () => {
    try {
      const { discovery, collected } = await run();
      console.log("[discover]", JSON.stringify({ leads: discovery.leads, boards: discovery.boards.length, collected: collected.length }));
    } catch (e) {
      console.error("[discover]", e);
    }
  });
  return Response.json({ accepted: true }, { status: 202 });
}
