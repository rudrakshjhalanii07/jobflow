import { after } from "next/server";
import { z } from "zod";
import { checkHnLinks, summarizeLinkCheck } from "@/lib/discovery/link-check-run";
import { invalid, mailEndpoint } from "@/lib/mail/endpoint";

export const maxDuration = 300;
/** No new job is started after this; the rest come first next time (least recently checked first). */
const BUDGET_MS = 240_000;

const requestSchema = z.object({
  trigger: z.enum(["schedule", "manual"]).default("manual"),
  wait: z.boolean().default(false),
});

/**
 * POST /api/link-check: the HN apply-link check (`pnpm check-links --write`)
 * for the owner, run daily by pg_cron (jobflow-link-check). Closes HN jobs
 * whose post is deleted or marked filled, or whose ATS posting is gone, and
 * reopens ones it closed whose evidence went away. Same bearer secret as
 * /api/collect. Answers 202 and works in the background unless `wait` is set.
 */
export async function POST(request: Request) {
  const started = Date.now();
  const auth = mailEndpoint(request);
  if ("response" in auth) return auth.response;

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
  if (!parsed.success) return invalid(parsed.error.issues);
  const { trigger, wait } = parsed.data;
  const { db, owner } = auth;

  const { data: profile, error } = await db.from("profiles").select("is_test_account").eq("id", owner).maybeSingle();
  if (error || !profile) return Response.json({ error: "Owner profile not found." }, { status: 500 });
  if (profile.is_test_account) return Response.json({ error: "The link check runs for the real owner only." }, { status: 409 });

  const run = async () => {
    const summary = summarizeLinkCheck(await checkHnLinks(db, owner, { write: true, deadline: started + BUDGET_MS }));
    const { error: logError } = await db.from("activity_log").insert({
      user_id: owner,
      entity_type: "source",
      action: "link_check.run",
      details: { trigger, ...summary, seconds: Math.round((Date.now() - started) / 1000) },
    });
    if (logError) console.error("[link-check] activity log failed", logError.message);
    return summary;
  };

  if (wait) {
    try {
      return Response.json(await run());
    } catch (e) {
      console.error("[link-check]", e);
      return Response.json({ error: "Link check failed." }, { status: 500 });
    }
  }
  after(async () => {
    try {
      console.log("[link-check]", JSON.stringify(await run()));
    } catch (e) {
      console.error("[link-check]", e);
    }
  });
  return Response.json({ accepted: true }, { status: 202 });
}
