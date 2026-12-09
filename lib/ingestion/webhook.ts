import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** Most jobs accepted in one call; callers split larger batches. */
export const MAX_BATCH = 100;

/**
 * Check an `Authorization: Bearer <secret>` header in constant time. Both
 * sides are hashed first so the comparison never depends on, or leaks, the
 * secret's length.
 */
export function isAuthorized(header: string | null, secret: string): boolean {
  if (!header || !secret) return false;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return false;
  const given = createHash("sha256").update(match[1]).digest();
  const expected = createHash("sha256").update(secret).digest();
  return timingSafeEqual(given, expected);
}

/**
 * The body of POST /api/ingest. Jobs are validated one by one by
 * `ingestJob`, so a single bad job is reported without rejecting the batch.
 */
export const ingestRequestSchema = z.object({
  /** What started the call; stored on the run. */
  trigger: z.enum(["schedule", "webhook", "n8n", "manual"]).default("webhook"),
  /** Label for the run, e.g. "greenhouse" or "gmail_linkedin_alerts". */
  sourceType: z.string().trim().min(1).max(64).regex(/^[a-z0-9_]+$/, "Use lowercase letters, digits and _").default("webhook"),
  /** A repeat call with the same key is answered from the first run and not processed again. */
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
  jobs: z.array(z.unknown()).min(1, "Send at least one job").max(MAX_BATCH, `Send at most ${MAX_BATCH} jobs per call`),
});

export type IngestRequest = z.output<typeof ingestRequestSchema>;
