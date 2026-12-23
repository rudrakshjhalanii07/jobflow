import { PRODUCT_TITLE, titleKind } from "@/lib/matching/classify";

// Which of your base résumés fits a job, read from the job's title. Rules,
// not a model: each pick carries the words in the title that decided it.
//
// A job's title gives a track (product, technical product, full stack,
// backend, frontend, mobile). Each base résumé gets a track the same way,
// from its name, then its headline. The pick is a résumé on the same track,
// or the nearest one when there isn't (a backend job falls back to your full
// stack résumé). Approved résumés come before drafts. No track, no pick.

export const RESUME_TRACKS = ["technical_product", "product", "fullstack", "backend", "frontend", "mobile"] as const;
export type ResumeTrack = (typeof RESUME_TRACKS)[number];

export const TRACK_LABEL: Record<ResumeTrack, string> = {
  technical_product: "technical product",
  product: "product",
  fullstack: "full stack",
  backend: "backend",
  frontend: "frontend",
  mobile: "mobile",
};

const NEAREST: Record<ResumeTrack, ResumeTrack[]> = {
  technical_product: ["product"],
  product: ["technical_product"],
  fullstack: ["backend", "frontend"],
  backend: ["fullstack"],
  frontend: ["fullstack"],
  mobile: ["fullstack"],
};

// A product role is technical when its title names a technical domain.
const TECHNICAL_PRODUCT = /\b(technical|tpm|platform|ai|ml|llm|gen\s?ai|data|api|apis|developer|infrastructure|infra|devops|security|cloud|sdk)\b/i;
const TPM = /\btpm\b/i;
const PRODUCT_JUNIOR = /\b(product (?:associate|executive|analyst)|apm)\b/i;
const FULLSTACK = /\b(full[\s-]?stack|fullstack|mern|mean)\b/i;
const BACKEND = /\b(back[\s-]?end|backend|server[\s-]side|api engineer|database|postgres(?:ql)?|python|java|golang|platform engineer|data engineer)\b/i;
const FRONTEND = /\b(front[\s-]?end|frontend|ui engineer|ui developer|react developer|design engineer)\b/i;
const MOBILE = /\b(mobile|ios|android|react native|flutter)\b/i;
const SOFTWARE = /\b(software|developers?|sde|programmer|mts|member of technical staff)\b/i;
// Engineering that isn't software: no résumé here is for it.
const NOT_SOFTWARE = /\b(mechanical|facilit(?:y|ies)|plant|hardware|firmware|embedded|mechatronics|electrical|civil|controls?|environmental|safety|utilities|r&d|process development|uas|drones?)\b/i;

export type TrackReading = { track: ResumeTrack; evidence: string | null };

const hit = (re: RegExp, text: string) => text.match(re)?.[0] ?? null;

/** A job title's track, and the words that decided it. Null for roles no résumé here is for. */
export function jobTrack(title: string): TrackReading | null {
  const t = title.trim();
  if (!t) return null;
  if (PRODUCT_TITLE.test(t)) {
    const tech = hit(TECHNICAL_PRODUCT, t);
    return tech ? { track: "technical_product", evidence: tech } : { track: "product", evidence: hit(PRODUCT_TITLE, t) };
  }
  const tpm = hit(TPM, t);
  if (tpm) return { track: "technical_product", evidence: tpm };
  // Entry-level product titles the matcher's product rule leaves out.
  const junior = hit(PRODUCT_JUNIOR, t);
  if (junior) return { track: "product", evidence: junior };

  const kind = titleKind(t);
  if (kind === "other") return null;
  if (NOT_SOFTWARE.test(t) && !SOFTWARE.test(t)) return null;
  for (const [track, re] of [["fullstack", FULLSTACK], ["backend", BACKEND], ["frontend", FRONTEND], ["mobile", MOBILE]] as const) {
    const word = hit(re, t);
    if (word) return { track, evidence: word };
  }
  // A general engineering title ("Software Engineer", "Founding Engineer"):
  // the full stack résumé is the broad one.
  return kind === "engineering" || SOFTWARE.test(t) ? { track: "fullstack", evidence: null } : null;
}

/** A résumé's track, from its name, or its headline when the name doesn't say. */
export function resumeTrack(name: string, headline?: string | null): ResumeTrack | null {
  for (const text of [name, headline ?? ""]) {
    if (!text.trim()) continue;
    if (/\btechnical\b[^·|]*\bproduct\b|\bproduct\b[^·|]*\btechnical\b|\btpm\b|\bai product\b/i.test(text)) return "technical_product";
    if (PRODUCT_TITLE.test(text) || /\b(apm|product manager)\b/i.test(text)) return "product";
    if (FULLSTACK.test(text)) return "fullstack";
    if (/\b(back[\s-]?end|backend)\b/i.test(text)) return "backend";
    if (/\b(front[\s-]?end|frontend)\b/i.test(text)) return "frontend";
    if (MOBILE.test(text)) return "mobile";
  }
  return null;
}

export type PickableResume = { id: string; name: string; kind: string; status: string; headline?: string | null; updatedAt?: string | null };
export type ResumePick = { id: string; name: string; track: ResumeTrack; exact: boolean; reason: string };

/** The base résumé that fits a job's title best, with the reason. Null when none fits. */
export function pickResume(jobTitle: string, resumes: readonly PickableResume[]): ResumePick | null {
  const reading = jobTrack(jobTitle);
  if (!reading) return null;
  const byTrack = new Map<ResumeTrack, PickableResume[]>();
  for (const r of resumes) {
    if (r.kind !== "base") continue;
    const track = resumeTrack(r.name, r.headline);
    if (!track) continue;
    byTrack.set(track, [...(byTrack.get(track) ?? []), r]);
  }
  const best = (list: PickableResume[]) =>
    [...list].sort(
      (a, b) => Number(b.status === "approved") - Number(a.status === "approved") || (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""),
    )[0];

  const why = reading.evidence ? `the title says “${reading.evidence}”` : "it’s a general engineering title";
  const same = byTrack.get(reading.track);
  if (same?.length) {
    const r = best(same);
    return { id: r.id, name: r.name, track: reading.track, exact: true, reason: `A ${TRACK_LABEL[reading.track]} role: ${why}.` };
  }
  for (const near of NEAREST[reading.track]) {
    const list = byTrack.get(near);
    if (!list?.length) continue;
    const r = best(list);
    return {
      id: r.id,
      name: r.name,
      track: near,
      exact: false,
      reason: `A ${TRACK_LABEL[reading.track]} role (${why}); you have no ${TRACK_LABEL[reading.track]} résumé, so the ${TRACK_LABEL[near]} one is closest.`,
    };
  }
  return null;
}
