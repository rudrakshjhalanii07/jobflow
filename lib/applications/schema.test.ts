import { describe, expect, it } from "vitest";
import { listHref } from "@/lib/list-params";
import {
  appliedAtOnStatusChange,
  applicationDateSchema,
  applicationDetailsSchema,
  applicationStateParams,
  createApplicationSchema,
  labelTaken,
  newStatusSchema,
  parseApplicationListState,
  placeNewStatus,
  reorderStatuses,
  sameDay,
  todayAsDay,
  type StatusLike,
} from "./schema";

const UUID = "6f1c1f0e-1d2a-4a8b-9c3d-1e2f3a4b5c6d";

const DEFAULTS: StatusLike[] = [
  ["preparing", "Preparing", false],
  ["applied", "Applied", false],
  ["outreach_sent", "Outreach sent", false],
  ["interview", "Interview", false],
  ["offer", "Offer", false],
  ["rejected", "Rejected", true],
  ["withdrawn", "Withdrawn", true],
  ["archived", "Archived", true],
].map(([key, label, closed], i) => ({ id: key as string, label: label as string, system_key: key as string, is_closed: closed as boolean, position: (i + 1) * 10 }));

describe("application list state", () => {
  it("defaults to the board, recently updated, page 1", () => {
    expect(parseApplicationListState({})).toEqual({ filters: {}, sort: "updated", view: "board", paging: { page: 1, perPage: 25 } });
  });

  it("parses filters and drops invalid ones", () => {
    const s = parseApplicationListState({ q: " acme ", status: UUID, stage: "open", due: "1", sort: "follow_up", view: "table" });
    expect(s.filters).toEqual({ q: "acme", status: UUID, stage: "open", due: "1" });
    expect(s.sort).toBe("follow_up");
    expect(s.view).toBe("table");
    const bad = parseApplicationListState({ status: "applied", stage: "won", due: "yes", sort: "x", view: "cards" });
    expect(bad.filters).toEqual({});
    expect(bad.sort).toBe("updated");
    expect(bad.view).toBe("board");
  });

  it("board and table share the same URL state apart from the view", () => {
    const s = parseApplicationListState({ q: "acme", stage: "open", sort: "company", page: "2" });
    const board = listHref("/applications", applicationStateParams(s), { view: undefined, page: "2" });
    const table = listHref("/applications", applicationStateParams(s), { view: "table", page: "2" });
    expect(board).toBe("/applications?page=2&q=acme&sort=company&stage=open");
    expect(table).toBe("/applications?page=2&q=acme&sort=company&stage=open&view=table");
  });
});

describe("create and edit validation", () => {
  it("requires a job and a status, applied date optional", () => {
    expect(createApplicationSchema.safeParse({ jobId: UUID, statusId: UUID, appliedAt: "" }).data).toEqual({ jobId: UUID, statusId: UUID, appliedAt: null });
    expect(createApplicationSchema.safeParse({ jobId: "x", statusId: UUID, appliedAt: null }).success).toBe(false);
  });

  it("normalises dates and blanks", () => {
    const r = applicationDetailsSchema.safeParse({
      applicationId: UUID,
      appliedAt: "2026-12-01",
      resumeVersion: "  v3 (backend)  ",
      salaryExpectation: "",
      coverLetter: " ",
      notes: "Spoke to Priya",
    });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({
      applicationId: UUID,
      appliedAt: "2026-12-01T00:00:00.000Z",
      resumeVersion: "v3 (backend)",
      salaryExpectation: null,
      coverLetter: null,
      notes: "Spoke to Priya",
    });
  });

  it("rejects bad dates and overlong fields with a readable message", () => {
    const r = applicationDetailsSchema.safeParse({ applicationId: UUID, appliedAt: "31/12/2026", resumeVersion: "x".repeat(201) });
    expect(r.success).toBe(false);
    const messages = r.error!.issues.map((i) => i.message);
    expect(messages).toContain("Enter a valid date");
    expect(messages).toContain("Keep it under 200 characters");
  });

  it("validates interview and follow-up dates", () => {
    expect(applicationDateSchema.safeParse({ applicationId: UUID, kind: "interview", title: "Round 1", dueAt: "2027-01-20T09:00:00.000Z" }).success).toBe(true);
    expect(applicationDateSchema.safeParse({ applicationId: UUID, kind: "custom", title: "x", dueAt: "2027-01-20T09:00:00.000Z" }).success).toBe(false);
    expect(applicationDateSchema.safeParse({ applicationId: UUID, kind: "interview", title: " ", dueAt: "2027-01-20T09:00:00.000Z" }).success).toBe(false);
  });
});

describe("status rules", () => {
  it("validates labels", () => {
    expect(newStatusSchema.safeParse({ label: " On hold ", isClosed: false }).data).toEqual({ label: "On hold", isClosed: false });
    expect(newStatusSchema.safeParse({ label: "", isClosed: false }).success).toBe(false);
    expect(newStatusSchema.safeParse({ label: "x".repeat(41), isClosed: false }).success).toBe(false);
    expect(newStatusSchema.safeParse({ label: "two\nlines", isClosed: false }).success).toBe(false);
  });

  it("detects duplicate labels the way the database does", () => {
    expect(labelTaken(DEFAULTS, "  applied ")).toBe(true);
    expect(labelTaken(DEFAULTS, "Applied", "applied")).toBe(false);
    expect(labelTaken(DEFAULTS, "On hold")).toBe(false);
  });

  it("reorders by swapping neighbours and renumbering", () => {
    expect(reorderStatuses(DEFAULTS, "applied", "up")).toEqual([
      { id: "applied", position: 10 },
      { id: "preparing", position: 20 },
    ]);
    expect(reorderStatuses(DEFAULTS, "preparing", "up")).toEqual([]);
    expect(reorderStatuses(DEFAULTS, "archived", "down")).toEqual([]);
    expect(reorderStatuses(DEFAULTS, "missing", "down")).toEqual([]);
  });

  it("places a new open status after the last open one, closed ones at the end", () => {
    const open = placeNewStatus(DEFAULTS, false);
    expect(open.position).toBe(60);
    expect(open.updates).toEqual([
      { id: "rejected", position: 70 },
      { id: "withdrawn", position: 80 },
      { id: "archived", position: 90 },
    ]);
    const closed = placeNewStatus(DEFAULTS, true);
    expect(closed).toEqual({ position: 90, updates: [] });
  });

  it("never produces colliding positions after repeated additions", () => {
    let list = [...DEFAULTS];
    for (let n = 0; n < 5; n++) {
      const { position, updates } = placeNewStatus(list, n % 2 === 0);
      list = list.map((s) => ({ ...s, position: updates.find((u) => u.id === s.id)?.position ?? s.position }));
      list.push({ id: `c${n}`, label: `Custom ${n}`, system_key: null, is_closed: n % 2 === 0, position });
      expect(new Set(list.map((s) => s.position)).size).toBe(list.length);
    }
  });

  it("sets the applied date only when moving to Applied without one", () => {
    const now = new Date("2026-12-09T08:00:00Z");
    expect(appliedAtOnStatusChange({ system_key: "applied" }, null, "Asia/Kolkata", now)).toBe("2026-12-09T00:00:00.000Z");
    expect(appliedAtOnStatusChange({ system_key: "applied" }, "2026-12-01T00:00:00Z", "Asia/Kolkata", now)).toBeNull();
    expect(appliedAtOnStatusChange({ system_key: "interview" }, null, "Asia/Kolkata", now)).toBeNull();
    expect(appliedAtOnStatusChange({ system_key: null }, null, "Asia/Kolkata", now)).toBeNull();
  });

  it("records the applied day in the user's time zone, not the server's", () => {
    // 20:00 UTC on Dec 8 is already Dec 9 in India and still Dec 8 in New York.
    const late = new Date("2026-12-08T20:00:00Z");
    expect(todayAsDay("Asia/Kolkata", late)).toBe("2026-12-09T00:00:00.000Z");
    expect(todayAsDay("America/New_York", late)).toBe("2026-12-08T00:00:00.000Z");
    expect(todayAsDay(null, late)).toBe("2026-12-08T00:00:00.000Z");
    expect(todayAsDay("Not/AZone", late)).toBe("2026-12-08T00:00:00.000Z");
  });

  it("compares applied dates by calendar day", () => {
    expect(sameDay("2026-12-09T08:38:12.000Z", "2026-12-09T00:00:00.000Z")).toBe(true);
    expect(sameDay("2026-12-09T00:00:00.000Z", "2026-12-10T00:00:00.000Z")).toBe(false);
    expect(sameDay(null, null)).toBe(true);
    expect(sameDay(null, "2026-12-09T00:00:00.000Z")).toBe(false);
  });
});
