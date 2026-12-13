import { describe, expect, it } from "vitest";
import { leastRecentlyChecked, linkAction, summarizeLinkCheck } from "./link-check-run";
import { atsPostingFromUrl, combine, filledPhrase, hnVerdict, pageVerdict, type LinkVerdict } from "./link-check";

describe("filledPhrase", () => {
  it.each([
    "[FILLED] Acme | Senior Engineer | Remote",
    "FILLED: Acme | Backend Engineer",
    "Acme | Engineer (closed) | Berlin",
    "Acme | Engineer<p>Update: this role has been filled, thanks everyone!",
    "Acme | Engineer<p>EDIT: position filled",
    "Acme | Engineers<p>Edit: positions are now filled.",
    "Acme | Engineer<p>We are no longer hiring for this role.",
    "Acme | Engineer<p>Edit: we&#x27;re not hiring anymore",
    "Acme | Engineer<p>Hiring is now closed.",
  ])("finds the role is gone in %j", (text) => {
    expect(filledPhrase(text)).not.toBeNull();
  });

  it.each([
    "Closed Loop Inc | Senior Engineer | Remote",
    "Acme | Engineer<p>Our calendar is filled with interesting problems.",
    "Acme | Engineer<p>We replace closed-source tools with open ones.",
    "Acme | Engineer<p>Roles filled quickly last year, apply soon!",
    "Acme | Engineer<p>The office is closed on Fridays.",
    "",
  ])("leaves %j alone", (text) => {
    expect(filledPhrase(text)).toBeNull();
  });
});

describe("hnVerdict", () => {
  it("closes a missing or deleted post", () => {
    expect(hnVerdict("1", null).verdict).toBe("closed");
    expect(hnVerdict("1", { id: 1, deleted: true }).verdict).toBe("closed");
  });
  it("closes a post edited to say filled, quoting the phrase", () => {
    const v = hnVerdict("1", { id: 1, text: "[FILLED] Acme | Engineer" });
    expect(v.verdict).toBe("closed");
    expect(v.reason).toContain("[FILLED]");
  });
  it("keeps a live post, and a flagged one that doesn't say filled", () => {
    expect(hnVerdict("1", { id: 1, text: "Acme | Engineer" }).verdict).toBe("open");
    expect(hnVerdict("1", { id: 1, dead: true, text: "Acme | Engineer" }).verdict).toBe("open");
  });
  it("is unknown for a shape it can't read", () => {
    expect(hnVerdict("1", "oops").verdict).toBe("unknown");
  });
});

describe("atsPostingFromUrl", () => {
  it("reads one posting on each ATS", () => {
    expect(atsPostingFromUrl("https://job-boards.greenhouse.io/acme/jobs/6231864004")).toEqual({ type: "greenhouse", slug: "acme", id: "6231864004" });
    expect(atsPostingFromUrl("https://boards.greenhouse.io/acme/jobs/123?gh_src=hn")).toEqual({ type: "greenhouse", slug: "acme", id: "123" });
    expect(atsPostingFromUrl("https://jobs.lever.co/acme/6ed76ce8-4156-4b60-b120-403538bd66cd")).toMatchObject({ type: "lever", id: "6ed76ce8-4156-4b60-b120-403538bd66cd" });
    expect(atsPostingFromUrl("https://jobs.eu.lever.co/acme/6ed76ce8-4156-4b60-b120-403538bd66cd/apply")).toMatchObject({ type: "lever", region: "eu" });
    expect(atsPostingFromUrl("https://jobs.ashbyhq.com/ramp/0b5c1c1e-1b2a-4c3d-9e8f-123456789abc")).toMatchObject({ type: "ashby", slug: "ramp" });
  });
  it("ignores boards and other sites", () => {
    expect(atsPostingFromUrl("https://job-boards.greenhouse.io/acme")).toBeNull();
    expect(atsPostingFromUrl("https://jobs.lever.co/acme")).toBeNull();
    expect(atsPostingFromUrl("https://acme.com/careers")).toBeNull();
  });
});

describe("pageVerdict and combine", () => {
  const open: LinkVerdict = { verdict: "open", reason: "up" };
  const closed: LinkVerdict = { verdict: "closed", reason: "gone" };
  it("only flags a dead careers page, never closes on it", () => {
    expect(pageVerdict("https://acme.com/careers", 404).verdict).toBe("link_broken");
    expect(pageVerdict("https://acme.com/careers", 200).verdict).toBe("open");
    expect(pageVerdict("https://acme.com/careers", 503).verdict).toBe("unknown");
    expect(pageVerdict("https://acme.com/careers", null).verdict).toBe("unknown");
  });
  it("lets either closing signal win", () => {
    expect(combine(closed, open).verdict).toBe("closed");
    expect(combine(open, closed).verdict).toBe("closed");
    expect(combine(open, pageVerdict("https://x.dev/jobs", 404)).verdict).toBe("link_broken");
    expect(combine(open, null).verdict).toBe("open");
    expect(combine({ verdict: "unknown", reason: "?" }, open).verdict).toBe("unknown");
  });
});

describe("linkAction", () => {
  const v = (verdict: LinkVerdict["verdict"]): LinkVerdict => ({ verdict, reason: "" });
  it("closes an open job and leaves a closed one", () => {
    expect(linkAction(v("closed"), { closed_at: null, closedByCheck: false })).toBe("close");
    expect(linkAction(v("closed"), { closed_at: "2026-12-10T00:00:00Z", closedByCheck: true })).toBe("none");
  });
  it("reopens only what the check itself closed", () => {
    expect(linkAction(v("open"), { closed_at: "2026-12-10T00:00:00Z", closedByCheck: true })).toBe("reopen");
    expect(linkAction(v("open"), { closed_at: "2026-12-10T00:00:00Z", closedByCheck: false })).toBe("none");
  });
  it("never acts on an unknown result", () => {
    expect(linkAction(v("unknown"), { closed_at: null, closedByCheck: false })).toBe("none");
    expect(linkAction(v("unknown"), { closed_at: "2026-12-10T00:00:00Z", closedByCheck: true })).toBe("none");
  });
  it("flags a broken link without closing", () => {
    expect(linkAction(v("link_broken"), { closed_at: null, closedByCheck: false })).toBe("flag");
  });
});

describe("leastRecentlyChecked (scheduled runs rotate through every job)", () => {
  const job = (id: string, link_check?: Record<string, string>) => ({ id, source_metadata: link_check ? { link_check } : {} });
  it("puts never-checked jobs first, then the longest since a check or attempt", () => {
    const ordered = leastRecentlyChecked([
      job("recent", { checked_at: "2026-12-12T00:00:00Z" }),
      job("never-a"),
      job("old", { checked_at: "2026-12-01T00:00:00Z" }),
      job("old-but-tried", { checked_at: "2026-11-01T00:00:00Z", last_attempt_at: "2026-12-11T00:00:00Z" }),
      job("never-b"),
    ]);
    expect(ordered.map((j) => j.id)).toEqual(["never-a", "never-b", "old", "old-but-tried", "recent"]);
  });
  it("ignores unreadable timestamps", () => {
    expect(leastRecentlyChecked([job("a", { checked_at: "2026-12-12T00:00:00Z" }), job("b", { checked_at: "garbage" })]).map((j) => j.id)).toEqual(["b", "a"]);
  });
});

describe("summarizeLinkCheck", () => {
  it("counts actions and unknown verdicts", () => {
    const v = (verdict: LinkVerdict["verdict"]): LinkVerdict => ({ verdict, reason: "r" });
    expect(
      summarizeLinkCheck([
        { action: "close", result: v("closed") },
        { action: "none", result: v("unknown") },
        { action: "flag", result: v("link_broken") },
        { action: "reopen", result: v("open") },
        { action: "none", result: v("open") },
      ]),
    ).toEqual({ checked: 5, close: 1, reopen: 1, flag: 1, unknown: 1 });
  });
});
