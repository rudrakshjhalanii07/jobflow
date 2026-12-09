import { describe, expect, it } from "vitest";
import { MAX_BATCH, ingestRequestSchema, isAuthorized } from "./webhook";

const SECRET = "s".repeat(48);

describe("isAuthorized", () => {
  it("accepts the right bearer secret, in any scheme case", () => {
    expect(isAuthorized(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(isAuthorized(`bearer ${SECRET}`, SECRET)).toBe(true);
  });

  it("rejects a missing, malformed or wrong header", () => {
    expect(isAuthorized(null, SECRET)).toBe(false);
    expect(isAuthorized("", SECRET)).toBe(false);
    expect(isAuthorized(SECRET, SECRET)).toBe(false);
    expect(isAuthorized(`Basic ${SECRET}`, SECRET)).toBe(false);
    expect(isAuthorized(`Bearer ${SECRET}x`, SECRET)).toBe(false);
    expect(isAuthorized(`Bearer ${SECRET.slice(1)}`, SECRET)).toBe(false);
  });

  it("never authorizes when no secret is configured", () => {
    expect(isAuthorized("Bearer ", "")).toBe(false);
    expect(isAuthorized("Bearer x", "")).toBe(false);
  });
});

describe("ingestRequestSchema", () => {
  it("fills defaults", () => {
    const parsed = ingestRequestSchema.parse({ jobs: [{}] });
    expect(parsed.trigger).toBe("webhook");
    expect(parsed.sourceType).toBe("webhook");
    expect(parsed.idempotencyKey).toBeUndefined();
  });

  it("requires between one and MAX_BATCH jobs", () => {
    expect(ingestRequestSchema.safeParse({ jobs: [] }).success).toBe(false);
    expect(ingestRequestSchema.safeParse({ jobs: Array(MAX_BATCH).fill({}) }).success).toBe(true);
    expect(ingestRequestSchema.safeParse({ jobs: Array(MAX_BATCH + 1).fill({}) }).success).toBe(false);
  });

  it("rejects unknown triggers and odd source labels", () => {
    expect(ingestRequestSchema.safeParse({ trigger: "cron", jobs: [{}] }).success).toBe(false);
    expect(ingestRequestSchema.safeParse({ sourceType: "Green House", jobs: [{}] }).success).toBe(false);
    expect(ingestRequestSchema.safeParse({ sourceType: "gmail_linkedin_alerts", jobs: [{}] }).success).toBe(true);
  });
});
