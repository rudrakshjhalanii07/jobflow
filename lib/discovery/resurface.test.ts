import { describe, expect, it } from "vitest";
import { findPlaces } from "@/lib/eligibility/geo";
import { titleKind } from "@/lib/matching/classify";
import { placeSignature, resurfaceReason, type RejectedSnapshot } from "./resurface";
import type { Verification } from "./verify";

type Role = { title: string; location: string | null; eligibility?: string; strong?: boolean };

function verification(roles: Role[], signals: Verification["signals"] = { ownership: null, name: 'Board "pulse" matches Pulse' }): Verification {
  const screened = roles.map((r) => ({
    job: { source: "ashby" as const, title: r.title, companyName: "Pulse", location: r.location ?? undefined },
    screening: { keep: true, relevance: "highly_relevant" as const, eligibility: (r.eligibility ?? "likely") as never, reasons: [], strong: r.strong ?? true },
  }));
  return {
    ref: { type: "ashby", slug: "pulse" },
    key: "ashby:pulse",
    live: roles.length > 0,
    boardName: null,
    signals,
    postings: roles.length,
    strong: screened.filter((s) => s.screening.strong).length,
    kept: roles.length,
    examples: [],
    decision: "review",
    confidence: "medium",
    reasons: [],
    screened: screened as never,
    config: {},
  };
}

// What the owner rejected on 2026-12-10 (Pulse): San Francisco on-site roles.
const REJECTED: RejectedSnapshot = {
  signals: { ownership: null, name: 'Board "pulse" matches Pulse' },
  examples: [
    { title: "Design Engineer", location: "San Francisco", eligibility: "likely" },
    { title: "Solutions Engineer", location: "San Francisco", eligibility: "likely" },
  ],
};

describe("resurfacing rejected boards", () => {
  it("keeps a board rejected when nothing relevant is open", () => {
    expect(resurfaceReason(REJECTED, verification([]))).toBeNull();
    expect(resurfaceReason(REJECTED, verification([{ title: "Engineer", location: "Bengaluru", strong: false }]))).toBeNull();
  });

  it("keeps it rejected for new titles in the same place", () => {
    expect(resurfaceReason(REJECTED, verification([{ title: "Senior Backend Engineer", location: "San Francisco, CA" }]))).toBeNull();
    expect(resurfaceReason(REJECTED, verification([{ title: "Staff Engineer", location: "SF Bay Area" }]))).toBeNull();
  });

  it("brings it back for a role in a different place, remote, or with a better verdict", () => {
    expect(resurfaceReason(REJECTED, verification([{ title: "Backend Engineer", location: "Bengaluru" }]))).toMatch(/Different role: "Backend Engineer" \(Bengaluru\)/);
    expect(resurfaceReason(REJECTED, verification([{ title: "Engineer", location: "Remote - Worldwide" }]))).toMatch(/not where the rejected roles were/);
    expect(resurfaceReason(REJECTED, verification([{ title: "Engineer", location: "San Francisco", eligibility: "eligible" }]))).toMatch(/is eligible for you/);
  });

  it("brings it back on new evidence that it is the company's board", () => {
    const linked = verification([{ title: "Engineer", location: "San Francisco" }], {
      ownership: "Linked from the company's own site (https://pulse.example/careers)",
      name: 'Board "pulse" matches Pulse',
    });
    expect(resurfaceReason(REJECTED, linked)).toMatch(/^New evidence: Linked from the company's own site/);
  });

  it("doesn't guess when nothing was recorded about the rejection", () => {
    expect(resurfaceReason({ signals: REJECTED.signals, examples: [] }, verification([{ title: "Engineer", location: "Bengaluru" }]))).toBeNull();
  });

  it("compares places by country", () => {
    expect(placeSignature({ location: "San Francisco", remote: false })).toBe(placeSignature({ location: "New York", remote: false }));
    expect(placeSignature({ location: "San Francisco", remote: false })).not.toBe(placeSignature({ location: "San Francisco", remote: true }));
  });
});

describe("German titles and places (rules v3)", () => {
  it("reads German engineering and other roles from the title", () => {
    expect(titleKind("Softwareentwickler (m/w/d)")).toBe("engineering");
    expect(titleKind("Senior Full-Stack Entwicklerin (m/w/d)")).toBe("engineering");
    expect(titleKind("Fachinformatiker für Anwendungsentwicklung (m/w/d)")).toBe("engineering");
    expect(titleKind("Anlagenmechaniker SHK (m/w/d) Wärmepumpen")).toBe("other");
    expect(titleKind("Bauleiter (m/w/d) SHK")).toBe("other");
    expect(titleKind("Mitarbeiter Vertrieb Innendienst (m/w/d)")).toBe("other");
    expect(titleKind("Geschäftsentwickler (m/w/d)")).not.toBe("engineering");
    expect(titleKind("Ausbildung zum Elektroniker (m/w/d)")).toBe("other");
    // English titles are unchanged.
    expect(titleKind("Senior Software Engineer")).toBe("engineering");
    expect(titleKind("Account Executive")).toBe("other");
  });

  it("knows more German cities and German country names", () => {
    expect([...findPlaces("Göttingen").countries]).toEqual(["DE"]);
    expect([...findPlaces("Nürnberg / Hannover").countries]).toEqual(["DE"]);
    expect([...findPlaces("Spanien").countries]).toEqual(["ES"]);
    expect([...findPlaces("Österreich").countries]).toEqual(["AT"]);
    // Ambiguous names stay unknown.
    expect(findPlaces("Münster").countries.size).toBe(0);
    expect(findPlaces("Freiburg").countries.size).toBe(0);
  });
});
