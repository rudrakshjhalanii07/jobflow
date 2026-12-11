// Phase 5A-1: start stage, automatic follow-ups, follow-up buckets and the
// "who's involved" rules. Pure functions only; the database rules behind them
// (undisclosed employer, agency not employer, owner-only links) are checked by
// the migration replay and the e2e tests.
import { describe, expect, it } from "vitest";
import {
  addDays,
  applicationPeopleSchema,
  followUpBucket,
  followUpDueAt,
  followUpPlanForMove,
  parseFollowUpSettings,
  startStatus,
  zonedTimeToUtc,
  type StatusLike,
} from "./schema";

const UUID = "6f1c1f0e-1d2a-4a8b-9c3d-1e2f3a4b5c6d";
const s = (system_key: string | null, position: number, is_closed = false, label = system_key ?? "Custom"): StatusLike => ({
  id: `${position}`,
  label,
  position,
  system_key,
  is_closed,
});
const PIPELINE = [s("interested", 5), s("preparing", 10), s("ready_for_review", 15), s("applied", 20), s("assessment", 35), s("interview", 40), s("rejected", 60, true)];

describe("startStatus (where a new application starts)", () => {
  it("starts in Interested", () => {
    expect(startStatus(PIPELINE)?.system_key).toBe("interested");
  });
  it("falls back to the first open stage when Interested is gone", () => {
    expect(startStatus([s("rejected", 1, true), s("preparing", 10), s("applied", 20)])?.system_key).toBe("preparing");
  });
  it("finds Interested even if it was moved down the pipeline", () => {
    expect(startStatus([s("preparing", 10), s("interested", 50)])?.system_key).toBe("interested");
  });
  it("returns undefined for an empty pipeline", () => {
    expect(startStatus([])).toBeUndefined();
  });
});

describe("follow-up settings", () => {
  it("defaults to 7 days", () => {
    expect(parseFollowUpSettings({})).toEqual({ afterApplyDays: 7 });
    expect(parseFollowUpSettings(null)).toEqual({ afterApplyDays: 7 });
  });
  it("keeps a valid value, including 0 (off)", () => {
    expect(parseFollowUpSettings({ afterApplyDays: 10 })).toEqual({ afterApplyDays: 10 });
    expect(parseFollowUpSettings({ afterApplyDays: 0 })).toEqual({ afterApplyDays: 0 });
  });
  it("falls back to the default for junk", () => {
    expect(parseFollowUpSettings({ afterApplyDays: -3 })).toEqual({ afterApplyDays: 7 });
    expect(parseFollowUpSettings({ afterApplyDays: 999 })).toEqual({ afterApplyDays: 7 });
    expect(parseFollowUpSettings({ afterApplyDays: "soon" })).toEqual({ afterApplyDays: 7 });
  });
});

describe("dates in a time zone", () => {
  it("adds calendar days across a month end", () => {
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    expect(addDays("2026-12-28T00:00:00.000Z", 1)).toBe("2026-12-29");
  });
  it("finds 9:00 in Kolkata (UTC+5:30)", () => {
    expect(zonedTimeToUtc("2026-12-19", 9, "Asia/Kolkata").toISOString()).toBe("2026-12-19T03:30:00.000Z");
  });
  it("finds 9:00 in New York across a DST change", () => {
    expect(zonedTimeToUtc("2026-07-01", 9, "America/New_York").toISOString()).toBe("2026-07-01T13:00:00.000Z");
    expect(zonedTimeToUtc("2026-12-01", 9, "America/New_York").toISOString()).toBe("2026-12-01T14:00:00.000Z");
  });
  it("treats a missing or unknown zone as UTC", () => {
    expect(zonedTimeToUtc("2026-12-19", 9, null).toISOString()).toBe("2026-12-19T09:00:00.000Z");
    expect(zonedTimeToUtc("2026-12-19", 9, "Mars/Olympus").toISOString()).toBe("2026-12-19T09:00:00.000Z");
  });
});

describe("followUpDueAt (scheduling)", () => {
  it("is N days after the applied day, at 9:00 local", () => {
    expect(followUpDueAt("2026-12-12T00:00:00.000Z", { afterApplyDays: 7 }, "Asia/Kolkata")).toBe("2026-12-19T03:30:00.000Z");
  });
  it("is off at 0 days", () => {
    expect(followUpDueAt("2026-12-12T00:00:00.000Z", { afterApplyDays: 0 }, "Asia/Kolkata")).toBeNull();
  });
});

describe("followUpPlanForMove (status changes)", () => {
  const base = { appliedDay: "2026-12-12T00:00:00.000Z", hasPendingFollowUp: false, settings: { afterApplyDays: 7 }, timeZone: "Asia/Kolkata" };
  const applied = s("applied", 20);
  it("schedules a follow-up when an application moves into Applied", () => {
    expect(followUpPlanForMove({ ...base, target: applied })).toEqual({ kind: "schedule", dueAt: "2026-12-19T03:30:00.000Z" });
  });
  it("never schedules a second one while one is pending", () => {
    expect(followUpPlanForMove({ ...base, target: applied, hasPendingFollowUp: true })).toEqual({ kind: "none" });
  });
  it("does nothing for other open stages", () => {
    for (const key of ["interested", "preparing", "ready_for_review", "assessment", "interview"])
      expect(followUpPlanForMove({ ...base, target: s(key, 1) })).toEqual({ kind: "none" });
  });
  it("dismisses pending follow-ups when the application closes", () => {
    expect(followUpPlanForMove({ ...base, target: s("rejected", 60, true), hasPendingFollowUp: true })).toEqual({ kind: "dismiss" });
    expect(followUpPlanForMove({ ...base, target: s(null, 70, true, "Ghosted"), hasPendingFollowUp: true })).toEqual({ kind: "dismiss" });
  });
  it("has nothing to dismiss when none is pending", () => {
    expect(followUpPlanForMove({ ...base, target: s("withdrawn", 70, true) })).toEqual({ kind: "none" });
  });
  it("respects automatic follow-ups being off", () => {
    expect(followUpPlanForMove({ ...base, target: applied, settings: { afterApplyDays: 0 } })).toEqual({ kind: "none" });
  });
  it("needs an applied day to count from", () => {
    expect(followUpPlanForMove({ ...base, target: applied, appliedDay: null })).toEqual({ kind: "none" });
  });
});

describe("followUpBucket (overdue / today / upcoming)", () => {
  const now = new Date("2026-12-12T12:00:00.000Z"); // 17:30 in Kolkata
  const tz = "Asia/Kolkata";
  it("yesterday is overdue", () => {
    expect(followUpBucket("2026-12-11T03:30:00.000Z", now, tz)).toBe("overdue");
  });
  it("earlier today and later today are both today", () => {
    expect(followUpBucket("2026-12-12T03:30:00.000Z", now, tz)).toBe("today");
    expect(followUpBucket("2026-12-12T17:00:00.000Z", now, tz)).toBe("today"); // 22:30 local
  });
  it("uses the user's calendar day, not UTC's", () => {
    // 19:00 UTC on the 12th is 00:30 on the 13th in Kolkata: tomorrow.
    expect(followUpBucket("2026-12-12T19:00:00.000Z", now, tz)).toBe("upcoming");
  });
  it("later days are upcoming", () => {
    expect(followUpBucket("2026-12-19T03:30:00.000Z", now, tz)).toBe("upcoming");
  });
});

describe("applicationPeopleSchema (who's involved)", () => {
  const ok = { applicationId: UUID, channel: "agency", employerMode: "undisclosed", agencyName: "TalentCo" };
  it("accepts an agency application with the client undisclosed", () => {
    const r = applicationPeopleSchema.safeParse(ok);
    expect(r.success && r.data).toMatchObject({ channel: "agency", employerMode: "undisclosed", agencyName: "TalentCo", employerName: null });
  });
  it("treats blanks as empty", () => {
    const r = applicationPeopleSchema.safeParse({ applicationId: UUID, channel: "", employerMode: "posting", agencyName: "  ", recruiterName: "" });
    expect(r.success && r.data).toMatchObject({ channel: null, agencyName: null, recruiterName: null });
  });
  it("requires a name when the employer is another company", () => {
    const r = applicationPeopleSchema.safeParse({ applicationId: UUID, employerMode: "named" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].path).toEqual(["employerName"]);
  });
  it("requires a recruiter name when an email or link is given", () => {
    const r = applicationPeopleSchema.safeParse({ applicationId: UUID, employerMode: "posting", recruiterEmail: "riya@talentco.test" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].path).toEqual(["recruiterName"]);
  });
  it("refuses an unknown channel, a bad email and a non-http link", () => {
    expect(applicationPeopleSchema.safeParse({ ...ok, channel: "email" }).success).toBe(false);
    expect(applicationPeopleSchema.safeParse({ ...ok, recruiterName: "Riya", recruiterEmail: "not-an-email" }).success).toBe(false);
    expect(applicationPeopleSchema.safeParse({ ...ok, recruiterName: "Riya", recruiterLinkedin: "javascript:alert(1)" }).success).toBe(false);
  });
});
