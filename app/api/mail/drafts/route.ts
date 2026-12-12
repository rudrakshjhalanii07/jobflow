import { z } from "zod";
import { invalid, mailEndpoint, readJson } from "@/lib/mail/endpoint";
import { draftWork, recordDraftResults } from "@/lib/mail/service";
import { outreachFollowUpDays } from "@/lib/outreach/schema";

const gmailId = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_:-]+$/, "Use the Gmail id");

/**
 * GET /api/mail/drafts: outreach you approved and asked to have as a Gmail
 * draft (create), and drafts already made (track: still a draft, sent by
 * you, or deleted). The script creates drafts only; it never sends.
 */
export async function GET(request: Request) {
  const auth = mailEndpoint(request);
  if ("response" in auth) return auth.response;
  try {
    return Response.json(await draftWork(auth.db, auth.owner), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[mail/drafts]", e instanceof Error ? e.message : e);
    return Response.json({ error: "Could not load drafts." }, { status: 500 });
  }
}

const resultSchema = z.discriminatedUnion("state", [
  z.object({ outreachId: z.uuid(), state: z.literal("created"), draftId: gmailId, threadId: gmailId }),
  z.object({ outreachId: z.uuid(), state: z.literal("sent"), threadId: gmailId, sentAt: z.iso.datetime({ offset: true }) }),
  z.object({ outreachId: z.uuid(), state: z.literal("gone") }),
  z.object({ outreachId: z.uuid(), state: z.literal("failed"), error: z.string().max(1000) }),
]);
const bodySchema = z.object({ results: z.array(resultSchema).min(1).max(100) });

/** POST /api/mail/drafts: what the script did (created) or saw (sent, gone, failed). */
export async function POST(request: Request) {
  const auth = mailEndpoint(request);
  if ("response" in auth) return auth.response;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const parsed = bodySchema.safeParse(json.body);
  if (!parsed.success) return invalid(parsed.error.issues);
  try {
    const { data: profile } = await auth.db.from("profiles").select("follow_up_settings").eq("id", auth.owner).maybeSingle();
    const results = await recordDraftResults(auth.db, auth.owner, parsed.data.results, outreachFollowUpDays(profile?.follow_up_settings));
    return Response.json({ results });
  } catch (e) {
    console.error("[mail/drafts]", e instanceof Error ? e.message : e);
    return Response.json({ error: "Could not record the drafts." }, { status: 500 });
  }
}
