import { buildDigest } from "@/lib/digest/build";
import { digestData } from "@/lib/digest/service";
import { mailEndpoint } from "@/lib/mail/endpoint";

/** The digest covers at most this far back, however long since the last one. */
const MAX_LOOKBACK_MS = 7 * 86_400_000;
const DEFAULT_LOOKBACK_MS = 86_400_000;

/**
 * GET /api/digest?since=<ISO time of the last digest>: the daily digest for
 * the owner (new jobs for you, follow-ups and interviews due, emails waiting
 * for a decision, offers to answer, the link check's closures), as a subject
 * with text and HTML bodies. Reads only. The Apps Script in
 * integrations/daily-digest emails it to the script owner's own address.
 * Same bearer secret as /api/collect.
 */
export async function GET(request: Request) {
  const auth = mailEndpoint(request);
  if ("response" in auth) return auth.response;
  const url = new URL(request.url);
  const now = new Date();
  const asked = Date.parse(url.searchParams.get("since") ?? "");
  const since = new Date(Number.isNaN(asked) ? now.getTime() - DEFAULT_LOOKBACK_MS : Math.min(now.getTime(), Math.max(asked, now.getTime() - MAX_LOOKBACK_MS)));
  try {
    const data = await digestData(auth.db, auth.owner, { since, now, appUrl: url.origin });
    return Response.json({ since: data.since, ...buildDigest(data) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("[digest]", e instanceof Error ? e.message : e);
    return Response.json({ error: "Could not build the digest." }, { status: 500 });
  }
}
