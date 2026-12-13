import { describe, expect, it } from "vitest";
import { applicationPaths, breakdown, funnel, median, rate, weekly, weekStart, type AppInput, type StatusInfo, type Transition } from "./compute";

const statuses: StatusInfo[] = [
  ["interested", 10, false],
  ["preparing", 20, false],
  ["applied", 40, false],
  ["assessment", 50, false],
  ["interview", 70, false],
  ["offer", 80, false],
  ["rejected", 90, true],
  ["withdrawn", 100, true],
].map(([key, position, is_closed]) => ({ id: `s-${key}`, label: String(key), position: Number(position), system_key: String(key), is_closed: Boolean(is_closed) }));

const app = (id: string, status: string, a: Partial<AppInput> = {}): AppInput => ({
  id,
  created_at: "2026-12-01T00:00:00Z",
  applied_at: null,
  status_id: `s-${status}`,
  channel: null,
  source: "greenhouse",
  agency: false,
  ...a,
});
const t = (application_id: string, status: string, created_at: string): Transition => ({ application_id, to_status_id: `s-${status}`, created_at });

describe("applicationPaths", () => {
  const apps = [
    app("never-sent", "preparing"),
    app("rejected", "rejected", { applied_at: "2026-12-01T00:00:00.000Z", channel: "direct" }),
    app("offer", "offer", { applied_at: "2026-12-02T00:00:00.000Z", channel: "agency", agency: true, source: "hn" }),
    app("waiting", "applied", { applied_at: "2026-12-05T00:00:00.000Z" }),
    app("withdrawn", "withdrawn"),
  ];
  const transitions = [
    t("rejected", "applied", "2026-12-01T10:00:00Z"),
    t("rejected", "rejected", "2026-12-08T10:00:00Z"),
    t("offer", "applied", "2026-12-02T09:00:00Z"),
    t("offer", "assessment", "2026-12-05T09:00:00Z"),
    t("offer", "offer", "2026-12-12T09:00:00Z"),
    t("withdrawn", "interview", "2026-12-03T00:00:00Z"),
    t("withdrawn", "withdrawn", "2026-12-04T00:00:00Z"),
    { application_id: "waiting", to_status_id: null, created_at: "2026-12-05T00:00:00Z" },
  ];
  const paths = applicationPaths(apps, transitions, statuses);
  const by = Object.fromEntries(paths.map((p) => [p.id, p]));

  it("reads stages from the history and the current status", () => {
    expect(by["never-sent"]).toMatchObject({ applied: false, responded: false });
    expect(by.rejected).toMatchObject({ applied: true, responded: true, interview: false, offer: false, daysToResponse: 7, closed: true });
    expect(by.offer).toMatchObject({ applied: true, responded: true, interview: true, offer: true, daysToResponse: 3 });
    expect(by.waiting).toMatchObject({ applied: true, responded: false, daysToResponse: null });
  });
  it("infers applied from a later open stage even without an applied date", () => {
    expect(by.withdrawn).toMatchObject({ applied: true, interview: true, responded: true });
  });
  it("builds the funnel over applications sent", () => {
    expect(funnel(paths).map((r) => [r.stage, r.count])).toEqual([
      ["applied", 4],
      ["responded", 3],
      ["interview", 2],
      ["offer", 1],
    ]);
  });
  it("breaks down by source and channel", () => {
    expect(breakdown(paths, (p) => p.source ?? "unknown")).toEqual([
      { key: "greenhouse", applied: 3, responded: 2, interviews: 1, offers: 0 },
      { key: "hn", applied: 1, responded: 1, interviews: 1, offers: 1 },
    ]);
    expect(breakdown(paths, (p) => (p.agency ? "agency" : "direct")).map((r) => [r.key, r.applied])).toEqual([
      ["direct", 3],
      ["agency", 1],
    ]);
  });
  it("counts applications per week, empty weeks included", () => {
    const w = weekly(paths, new Date("2026-12-13T12:00:00Z"), 3);
    expect(w).toEqual([
      { week: "2026-11-23", count: 0 },
      { week: "2026-11-30", count: 3 },
      { week: "2026-12-07", count: 0 },
    ]);
  });
});

describe("helpers", () => {
  it("weekStart is the Monday", () => {
    expect(weekStart("2026-12-13")).toBe("2026-12-07");
    expect(weekStart("2026-12-07T23:00:00Z")).toBe("2026-12-07");
  });
  it("median and rate", () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(rate(1, 3)).toBe("33%");
    expect(rate(0, 0)).toBe("–");
  });
});
