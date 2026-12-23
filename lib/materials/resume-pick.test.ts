import { describe, expect, it } from "vitest";
import { jobTrack, pickResume, resumeTrack, type PickableResume } from "./resume-pick";

const base = (id: string, name: string, extra: Partial<PickableResume> = {}): PickableResume => ({ id, name, kind: "base", status: "draft", ...extra });

const FOUR: PickableResume[] = [
  base("pm", "Product Manager / APM", { headline: "Product Manager · 0-to-1 products, from discovery to launch" }),
  base("fs", "Full Stack Engineer", { headline: "Full Stack Engineer · interface to infrastructure" }),
  base("be", "Backend Engineer", { headline: "Backend Engineer · Postgres, APIs and data that has to be right" }),
  base("tpm", "Technical / AI Product Manager", { headline: "Technical Product Manager · platforms, data and developer-facing products" }),
];

describe("jobTrack", () => {
  it.each([
    ["Associate Product Manager", "product"],
    ["Product Manager - UPI", "product"],
    ["Website Product Manager", "product"],
    ["Product Owner - Website", "product"],
    ["Product Associate", "product"],
    ["Product Executive", "product"],
    ["Ai Product Manager", "technical_product"],
    ["Product Manager -API", "technical_product"],
    ["Product Manager, Data Platform", "technical_product"],
    ["Product Manager - Gen AI", "technical_product"],
    ["Senior Technical Product Manager", "technical_product"],
    ["[TPM] Senior Technical Product Manager, CI Platform (Bangkok-based, relocation provided)", "technical_product"],
    ["Full Stack Developer", "fullstack"],
    ["Senior Full-Stack Engineer (Backend-Focused)", "fullstack"],
    ["Staff Software Engineer (MERN + LangChain)", "fullstack"],
    ["Software Engineer", "fullstack"],
    ["Founding Engineer", "fullstack"],
    ["Backend Software Engineer - Python/Postgres [Remote / Global]", "backend"],
    ["Senior Software Engineer - Postgres Engine", "backend"],
    ["Java Software Engineer", "backend"],
    ["Frontend Developer (React) (Remote)", "frontend"],
    ["Sr. Frontend Software Engineer - Console Experience", "frontend"],
    ["Staff Software Engineer - iOS (Bangkok based, Relocation provided)", "mobile"],
  ])("%s → %s", (title, track) => {
    expect(jobTrack(title)?.track).toBe(track);
  });

  it("names the words that decided it", () => {
    expect(jobTrack("Senior Backend Developer")?.evidence).toBe("Backend");
    expect(jobTrack("Software Engineer")?.evidence).toBeNull();
  });

  it.each(["Category Manager", "Ecommerce Manager", "Founder's Office", "Senior Manager, Tax Controversy (Bangkok Based, Relocation Provided)", "", "Product Designer", "Product Marketing Manager"])(
    "no track for %j",
    (title) => {
      expect(jobTrack(title)).toBeNull();
    },
  );

  it.each(["Staff Mechanical Design Engineer", "Plant Utilities Engineer", "Senior Facilities Engineer", "Embedded Firmware Engineer", "Lead Hardware Engineer, UAS / Drones", "R&D Mechatronics Engineer"])(
    "no software résumé for %j",
    (title) => {
      expect(jobTrack(title)).toBeNull();
    },
  );

  it("does not read JavaScript as Java", () => {
    expect(jobTrack("JavaScript Engineer")?.track).toBe("fullstack");
  });
});

describe("resumeTrack", () => {
  it("reads the four role résumés", () => {
    expect(FOUR.map((r) => resumeTrack(r.name, r.headline))).toEqual(["product", "fullstack", "backend", "technical_product"]);
  });
  it("falls back to the headline when the name says nothing", () => {
    expect(resumeTrack("Main CV", "Backend Engineer · Node and Postgres")).toBe("backend");
    expect(resumeTrack("Main CV", null)).toBeNull();
  });
});

describe("pickResume", () => {
  it("picks the résumé on the job's track", () => {
    expect(pickResume("Associate Product Manager", FOUR)).toMatchObject({ id: "pm", exact: true });
    expect(pickResume("Product Manager, Data Platform", FOUR)).toMatchObject({ id: "tpm", exact: true });
    expect(pickResume("Senior Backend Developer", FOUR)).toMatchObject({ id: "be", exact: true });
    expect(pickResume("Full Stack Engineer", FOUR)).toMatchObject({ id: "fs", exact: true });
    expect(pickResume("AI Engineer", FOUR)).toMatchObject({ id: "fs", exact: true });
  });

  it("falls back to the nearest track and says so", () => {
    const pick = pickResume("Frontend Developer (React) (Remote)", FOUR);
    expect(pick).toMatchObject({ id: "fs", exact: false, track: "fullstack" });
    expect(pick?.reason).toContain("no frontend résumé");
    expect(pickResume("Senior Backend Developer", [FOUR[1]])).toMatchObject({ id: "fs", exact: false });
    expect(pickResume("Product Manager - Gen AI", [FOUR[0]])).toMatchObject({ id: "pm", exact: false });
  });

  it("prefers approved, then the newest", () => {
    const list = [
      base("old", "Backend Engineer", { status: "approved", updatedAt: "2026-01-01" }),
      base("new", "Backend Engineer v2", { status: "draft", updatedAt: "2026-12-01" }),
      base("newer", "Backend Engineer v3", { status: "approved", updatedAt: "2026-12-10" }),
    ];
    expect(pickResume("Backend Engineer", list)?.id).toBe("newer");
  });

  it("ignores tailored résumés and returns nothing when nothing fits", () => {
    expect(pickResume("Backend Engineer", [{ ...FOUR[2], kind: "tailored" }])).toBeNull();
    expect(pickResume("Category Manager", FOUR)).toBeNull();
    expect(pickResume("Product Manager", [FOUR[1], FOUR[2]])).toBeNull();
    expect(pickResume("Software Engineer", [])).toBeNull();
  });
});
