import { describe, expect, it } from "vitest";
import { dateRange, experienceEntrySchema, sortEntries, splitLines, splitList, type ExperienceEntry } from "./experience";
import { blocking, buildCorpus, checkQuotes, checkText, parseGrounding } from "./grounding";
import { checkResume, defaultContent, parseResumeContent, tailorContent } from "./resume";
import { answerTemplate, coverLetterDraft, libraryMatches, questionSimilarity } from "./templates";

// Fictional people and companies only: this repository is public.

const entry = (over: Partial<ExperienceEntry>): ExperienceEntry => ({
  id: crypto.randomUUID(),
  kind: "role",
  title: "Software Engineer",
  organization: "Example Co",
  location: null,
  start_date: "2022-01-01",
  end_date: null,
  is_current: true,
  summary: null,
  highlights: [],
  technologies: [],
  url: null,
  position: 0,
  ...over,
});

const work = entry({
  title: "Backend Engineer",
  organization: "Example Co",
  highlights: ["Cut API latency by 40% by moving hot paths to Redis", "Mentored 3 junior engineers", "Ran the on-call rota"],
  technologies: ["Node.js", "PostgreSQL", "Redis"],
});
const older = entry({ title: "Intern", organization: "Sample Labs", is_current: false, start_date: "2020-06-01", end_date: "2020-12-01", highlights: ["Wrote internal tools in Python"] });
const project = entry({ kind: "project", title: "Trail Planner", organization: null, highlights: ["Built a React Native app with 1,200 users"], technologies: ["React Native", "TypeScript"] });
const other = entry({ kind: "project", title: "CLI Notes", organization: null, highlights: ["A Go command-line tool"], technologies: ["Go"] });
const entries = [work, older, project, other];
const profile = { full_name: "Asha Example", headline: "Backend engineer", years_experience: 4, location: "Pune, India", salary_min: 2400000, salary_currency: "INR", salary_period: "year", work_authorized_countries: ["IN"] };

describe("experience entries", () => {
  it("splits highlights by line and drops bullets", () => {
    expect(splitLines("- One\n\n• Two\n3. Three\n  ")).toEqual(["One", "Two", "Three"]);
  });
  it("splits technologies, keeping your spelling, without duplicates", () => {
    expect(splitList("React, node.js\nReact ,  AWS")).toEqual(["React", "node.js", "AWS"]);
  });
  it("validates dates: a current entry has no end, nothing ends before it starts", () => {
    const base = { kind: "role", title: "X", highlights: "", technologies: "" };
    expect(experienceEntrySchema.safeParse({ ...base, isCurrent: "on", endDate: "2024-02" }).success).toBe(false);
    expect(experienceEntrySchema.safeParse({ ...base, startDate: "2024-05", endDate: "2024-02" }).success).toBe(false);
    const ok = experienceEntrySchema.parse({ ...base, startDate: "2024-02", endDate: "2024-05" });
    expect(ok.startDate).toBe("2024-02-01");
  });
  it("orders current first, then most recent", () => {
    expect(sortEntries([older, work]).map((e) => e.title)).toEqual(["Backend Engineer", "Intern"]);
    expect(dateRange(work)).toBe("Jan 2022 – Present");
  });
});

describe("grounding", () => {
  const corpus = buildCorpus(entries, profile, { title: "Senior Engineer II", companyName: "Acme 360" });

  it("passes text built from your own facts", () => {
    const g = checkText("At Example Co I cut API latency by 40% using Redis and PostgreSQL. I have 4 years of experience.", corpus);
    expect(g.issues).toEqual([]);
    expect(g.ok).toBe(true);
  });
  it("blocks numbers that appear nowhere in your facts", () => {
    const g = checkText("I cut latency by 70%.", corpus);
    expect(blocking(g).map((i) => i.kind)).toEqual(["number"]);
  });
  it("normalises number formats (1,200 = 1200) and allows the job's own numbers", () => {
    expect(checkText("An app with 1200 users, for the Engineer II role at Acme 360.", corpus).ok).toBe(true);
  });
  it("blocks technologies no entry mentions, even if the job asks for them", () => {
    const g = checkText("I've run Kubernetes clusters with Redis.", corpus);
    expect(blocking(g).map((i) => i.text)).toEqual(["Kubernetes"]);
  });
  it("blocks more years than your profile says, allows fewer", () => {
    expect(blocking(checkText("I have 8 years of experience.", corpus)).map((i) => i.kind)).toEqual(["years"]);
    expect(checkText("2 years of Node.js.", corpus).ok).toBe(true);
  });
  it("blocks unfilled placeholders", () => {
    const g = checkText("Hello\n[[Write: why this company]]", corpus);
    expect(g.ok).toBe(false);
    expect(g.issues[0].message).toBe("Still to write: why this company");
  });
  it("warns, without blocking, about organisations it can't find", () => {
    const g = checkText("I worked at Globex Corporation on payments.", corpus);
    expect(g.ok).toBe(true);
    expect(g.issues.map((i) => [i.level, i.text])).toEqual([["warn", "Globex Corporation"]]);
    expect(checkText("I worked at Sample Labs.", corpus).issues).toEqual([]);
  });
  it("ends a name at a sentence or line break", () => {
    expect(checkText("I interned at Sample Labs.\nSome of my work:", corpus).issues).toEqual([]);
    expect(checkText("I interned at Sample Labs. Some of my work follows.", corpus).issues).toEqual([]);
  });
  it("counts numbers you approved in your answer library, but not their technologies", () => {
    const vouched = buildCorpus(entries, profile, null, ["My notice period is 30 days. I know Kubernetes."]);
    expect(checkText("30 days.", vouched).ok).toBe(true);
    expect(checkText("30 days.", corpus).ok).toBe(false);
    expect(blocking(checkText("I've used Kubernetes.", vouched)).map((i) => i.kind)).toEqual(["technology"]);
  });
  it("checks résumé quotes word for word", () => {
    const issues = checkQuotes([{ entryId: work.id, highlights: ["Mentored 3 junior engineers", "Mentored 30 engineers"] }, { entryId: crypto.randomUUID(), highlights: [] }], entries);
    expect(issues.map((i) => i.kind)).toEqual(["stale_quote", "missing_entry"]);
  });
  it("reads back only results of its own version", () => {
    const g = checkText("x", corpus);
    expect(parseGrounding(JSON.parse(JSON.stringify(g)))).toEqual(g);
    expect(parseGrounding({ ...g, version: 0 })).toBeNull();
  });
});

describe("résumés", () => {
  const corpus = buildCorpus(entries, profile);
  it("a new base résumé takes every entry and highlight, and is grounded", () => {
    const c = defaultContent(entries, profile);
    expect(c.entries).toHaveLength(4);
    expect(c.entries[0].highlights).toEqual(work.highlights);
    expect(c.technologies).toContain("Redis");
    expect(checkResume(c, entries, corpus).issues).toEqual([]);
  });
  it("tailoring reorders and never adds text", () => {
    const base = defaultContent(entries, profile);
    const { content, gaps, notes } = tailorContent(base, entries, ["go", "kubernetes", "redis"]);
    // Work keeps its chronological place; the Go project now leads the projects.
    const titles = content.entries.map((s) => entries.find((e) => e.id === s.entryId)?.title);
    expect(titles.indexOf("CLI Notes")).toBeLessThan(titles.indexOf("Trail Planner"));
    expect(titles.slice(0, 2)).toEqual(["Backend Engineer", "Intern"]);
    expect(content.entries[0].highlights[0]).toMatch(/Redis/);
    expect(new Set(content.entries.flatMap((e) => e.highlights))).toEqual(new Set(base.entries.flatMap((e) => e.highlights)));
    expect(content.technologies.slice(0, 2).sort()).toEqual(["Go", "Redis"]);
    expect(gaps).toEqual(["Kubernetes"]);
    expect(notes.length).toBeGreaterThan(0);
    expect(checkResume(content, entries, corpus).ok).toBe(true);
  });
  it("a highlight edited in the library makes the résumé fail its check", () => {
    const c = defaultContent(entries, profile);
    const edited = entries.map((e) => (e.id === work.id ? { ...e, highlights: ["Cut API latency by 45%"] } : e));
    expect(checkResume(c, edited, buildCorpus(edited, profile)).ok).toBe(false);
  });
  it("reads broken stored content as empty", () => {
    expect(parseResumeContent({ entries: "nope" }).entries).toEqual([]);
  });
});

describe("drafting", () => {
  const job = { title: "Backend Engineer", companyName: "Acme", employerName: null, employerDisclosed: true, agencyName: null, technologies: ["nodejs", "redis", "kubernetes"] };

  it("a cover letter quotes your library, names the gaps, and leaves the why to you", () => {
    const d = coverLetterDraft({ entries, profile, job });
    expect(d.body).toContain("I'm applying for the Backend Engineer role at Acme.");
    expect(d.body).toContain("- Cut API latency by 40% by moving hot paths to Redis (Backend Engineer, Example Co)");
    expect(d.body).not.toMatch(/Kubernetes/);
    expect(d.notes.join(" ")).toMatch(/Kubernetes/);
    const g = checkText(d.body, buildCorpus(entries, profile, { title: job.title, companyName: job.companyName }));
    expect(blocking(g).map((i) => i.kind)).toEqual(["placeholder"]);
  });
  it("never names an undisclosed client", () => {
    const d = coverLetterDraft({ entries, profile, job: { ...job, employerDisclosed: false, agencyName: "TalentBridge" } });
    expect(d.body).not.toMatch(/Acme/);
    expect(d.body).toContain("Dear TalentBridge team,");
  });
  it("answers from the profile, or leaves a placeholder", () => {
    expect(answerTemplate("years_experience")!.draft({ entries, profile, job }).body).toBe("4 years.");
    expect(answerTemplate("years_experience")!.draft({ entries, profile: null, job }).body).toMatch(/^\[\[/);
    const salary = answerTemplate("salary")!.draft({ entries, profile, job }).body;
    expect(salary).toBe("I'm looking for at least INR 2400000 per year, depending on the full package.");
    expect(checkText(salary, buildCorpus(entries, profile)).ok).toBe(true);
    expect(answerTemplate("why_company")!.draft({ entries, profile, job }).body).toBe("[[Write: why Acme, in your own words]]");
  });
  it("finds library answers for similar questions", () => {
    expect(questionSimilarity("What is your notice period?", "Notice period")).toBe(1);
    const lib = [{ question: "What's your notice period?" }, { question: "Why do you want to join?" }];
    expect(libraryMatches("Notice period (in days)?", lib)).toEqual([lib[0]]);
  });
});
