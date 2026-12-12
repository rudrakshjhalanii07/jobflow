import { mailEndpoint } from "@/lib/mail/endpoint";
import { mailWatchlist } from "@/lib/mail/service";

/**
 * GET /api/mail/watch: what the Gmail Apps Script (integrations/gmail-replies)
 * should forward: known addresses and domains, ATS senders, company names to
 * look for in subjects, and threads already linked. Every other email stays
 * in Gmail.
 */
export async function GET(request: Request) {
  const auth = mailEndpoint(request);
  if ("response" in auth) return auth.response;
  try {
    return Response.json(await mailWatchlist(auth.db, auth.owner), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[mail/watch]", e instanceof Error ? e.message : e);
    return Response.json({ error: "Could not build the watch list." }, { status: 500 });
  }
}
