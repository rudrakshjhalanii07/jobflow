import { z } from "zod";
import { invalid, mailEndpoint, readJson } from "@/lib/mail/endpoint";
import { processInbound } from "@/lib/mail/service";

const gmailId = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/, "Use the Gmail id");

const bodySchema = z.object({
  /** Match and read, store nothing: the script's preview. */
  dryRun: z.boolean().default(false),
  messages: z
    .array(
      z.object({
        id: gmailId,
        threadId: gmailId,
        from: z.string().trim().min(1).max(400),
        subject: z.string().max(1_000).default(""),
        date: z.string().max(64).default(""),
        // The script sends at most this much of the plain text; only a snippet is stored.
        text: z.string().max(20_000).default(""),
      }),
    )
    .min(1, "Send at least one message")
    .max(30, "Send at most 30 messages per call"),
});

/**
 * POST /api/mail/inbound: emails the Apps Script forwarded because their
 * sender or subject is on the watch list. Each is matched to an application
 * or outreach and read; matched ones are stored with a snippet and, when the
 * email would move the application forward, a suggestion that waits for you.
 * Unmatched ones are dropped. Nothing changes an application's status here.
 */
export async function POST(request: Request) {
  const auth = mailEndpoint(request);
  if ("response" in auth) return auth.response;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const parsed = bodySchema.safeParse(json.body);
  if (!parsed.success) return invalid(parsed.error.issues);
  try {
    return Response.json(await processInbound(auth.db, auth.owner, parsed.data.messages, { dryRun: parsed.data.dryRun }));
  } catch (e) {
    console.error("[mail/inbound]", e instanceof Error ? e.message : e);
    return Response.json({ error: "Could not process the messages." }, { status: 500 });
  }
}
