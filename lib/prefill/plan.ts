import { questionSimilarity } from "@/lib/materials/library";

// What to put in each field of an application form. Pure: the browser side
// (lib/prefill/dom.ts) reads the form into FormField[], this decides, and the
// script fills. Rules:
//   - only facts from your profile and materials you approved;
//   - never demographic / equal-opportunity questions, consent or privacy
//     boxes, passwords or captchas: those are always left for you;
//   - an answer is used only when its question clearly matches the field;
//   - anything else, especially required fields, is listed as left for you.
// Nothing here (or anywhere in prefill) presses Submit.

export type FieldKind = "text" | "email" | "tel" | "url" | "number" | "textarea" | "select" | "radio" | "checkbox" | "file" | "other";

export type FormField = {
  /** data-jobflow-field value on the element (for radios: the group's first option). */
  key: string;
  kind: FieldKind;
  label: string;
  name: string;
  required: boolean;
  /** select options, or radio options with their own keys. */
  options: { key?: string; label: string; value: string }[];
  accept?: string;
};

export type ApprovedAnswer = { id: string; question: string; body: string };

export type PrefillPackage = {
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  location: string | null;
  linkedin: string | null;
  github: string | null;
  portfolio: string | null;
  resume: { id: string; path: string; fileName: string } | null;
  coverLetter: { id: string; text: string } | null;
  answers: ApprovedAnswer[];
};

export type FillSource = "profile" | "resume" | "cover_letter" | `answer:${string}`;
export type FillStep = { key: string; label: string; kind: FieldKind; value: string; source: FillSource; optionKey?: string };
export type LeftField = { label: string; required: boolean; reason: string };
export type FillPlan = { steps: FillStep[]; left: LeftField[] };

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[*:?]+/g, "").trim();

/** Questions JobFlow never answers for you. */
const NEVER = [
  /\b(gender|sex|pronouns?|race|racial|ethnicity|ethnic|hispanic|latino|veteran|disabilit(y|ies)|sexual orientation|transgender|caste|religion|marital|date of birth|age range)\b/,
  /\b(eeo|equal (employment )?opportunit|self[- ]identif|voluntary)\b/,
  /\b(consent|privacy|gdpr|terms|agree|acknowledge|certify|confirm that|accurate and complete|data (processing|protection|retention))\b/,
  /\b(password|captcha|signature|social security|ssn|aadhaar|pan number|passport number)\b/,
];

type Rule = { test: (f: FormField, l: string) => boolean; value: (p: PrefillPackage) => string | null; source: FillSource };

const textLike = (f: FormField) => ["text", "email", "tel", "url", "textarea", "other"].includes(f.kind);
const named = (f: FormField, re: RegExp) => re.test(norm(f.label)) || re.test(f.name.toLowerCase());

const RULES: Rule[] = [
  { test: (f) => textLike(f) && named(f, /\b(first[ _-]?name|given[ _-]?name|fname|firstname)\b/), value: (p) => p.firstName, source: "profile" },
  { test: (f) => textLike(f) && named(f, /\b(last[ _-]?name|surname|family[ _-]?name|lname|lastname)\b/), value: (p) => p.lastName, source: "profile" },
  {
    test: (f, l) => textLike(f) && !/(company|employer|school|university|reference|referr|preferred|nick|first|last|user)/.test(l) && (/^(full )?name$|^your (full )?name$|^legal name$/.test(l) || /(^|[._-])name$/.test(f.name.toLowerCase())),
    value: (p) => p.fullName,
    source: "profile",
  },
  { test: (f, l) => (f.kind === "email" || (textLike(f) && /\be-?mail\b/.test(l))) && !/(confirm|re-?enter|referr)/.test(l), value: (p) => p.email, source: "profile" },
  { test: (f, l) => (f.kind === "tel" || (textLike(f) && /\b(phone|mobile|contact number|whatsapp)\b/.test(l))) && f.kind !== "textarea", value: (p) => p.phone, source: "profile" },
  { test: (f, l) => textLike(f) && /\blinkedin\b/.test(l + " " + f.name.toLowerCase()), value: (p) => p.linkedin, source: "profile" },
  { test: (f, l) => textLike(f) && /\bgithub\b/.test(l + " " + f.name.toLowerCase()), value: (p) => p.github, source: "profile" },
  { test: (f, l) => textLike(f) && /\b(portfolio|personal (website|site)|website|blog)\b/.test(l), value: (p) => p.portfolio ?? p.github, source: "profile" },
  {
    test: (f, l) => textLike(f) && f.kind !== "textarea" && /^(current )?(location|city)( \(city\))?$|^where are you (currently )?(based|located)$|^current city$/.test(l),
    value: (p) => p.location,
    source: "profile",
  },
  { test: (f, l) => f.kind === "file" && /\b(resume|résumé|cv|curriculum)\b/.test(l + " " + f.name.toLowerCase()), value: (p) => p.resume?.path ?? null, source: "resume" },
  {
    test: (f, l) => f.kind === "textarea" && (/\bcover letter\b/.test(l + " " + f.name.toLowerCase()) || /^additional information$|^comments$/.test(l) || f.name === "comments"),
    value: (p) => p.coverLetter?.text ?? null,
    source: "cover_letter",
  },
];

/** The approved answer whose question clearly is this field's question. */
export function answerFor(label: string, answers: ApprovedAnswer[]): ApprovedAnswer | null {
  const l = norm(label);
  if (l.split(" ").length < 2) return null; // "Name", "Location": too short to match a question safely
  let best: { a: ApprovedAnswer; s: number } | null = null;
  for (const a of answers) {
    const s = questionSimilarity(l, a.question);
    const exact = norm(a.question) === l;
    if ((exact || s >= 0.7) && (!best || s > best.s)) best = { a, s: exact ? 2 : s };
  }
  return best?.a ?? null;
}

/** The option an answer picks: same text, or an answer that starts with it ("Yes, I …" → "Yes"). */
export function optionFor(answer: string, options: FormField["options"]): FormField["options"][number] | null {
  const a = norm(answer);
  const real = options.filter((o) => o.label.trim() && !/^(select|choose|please select|--)/i.test(o.label.trim()));
  const exact = real.find((o) => norm(o.label) === a);
  if (exact) return exact;
  const starts = real.filter((o) => a.startsWith(norm(o.label)) && /^[\s,.;:!-]/.test(a.slice(norm(o.label).length) || " "));
  return starts.length === 1 ? starts[0] : null;
}

export function planFill(fields: FormField[], pkg: PrefillPackage): FillPlan {
  const steps: FillStep[] = [];
  const left: LeftField[] = [];
  const usedAnswers = new Set<string>();
  let resumeUsed = false;

  for (const f of fields) {
    const l = norm(f.label);
    const display = f.label.trim() || f.name || "Unnamed field";
    if (NEVER.some((re) => re.test(l))) {
      left.push({ label: display, required: f.required, reason: "Personal or consent question: always yours to answer" });
      continue;
    }

    const rule = RULES.find((r) => r.test(f, l));
    if (rule) {
      const value = rule.value(pkg);
      if (rule.source === "resume" && resumeUsed) {
        left.push({ label: display, required: f.required, reason: "A second file field" });
      } else if (value) {
        steps.push({ key: f.key, label: display, kind: f.kind, value, source: rule.source });
        if (rule.source === "resume") resumeUsed = true;
      } else {
        const missing =
          rule.source === "resume" ? "No approved résumé with a PDF" : rule.source === "cover_letter" ? "No approved cover letter" : "Not in your profile (Settings)";
        left.push({ label: display, required: f.required, reason: missing });
      }
      continue;
    }

    if (f.kind === "file") {
      left.push({ label: display, required: f.required, reason: "File field JobFlow doesn't know" });
      continue;
    }

    const answer = answerFor(f.label, pkg.answers.filter((a) => !usedAnswers.has(a.id)));
    if (!answer) {
      left.push({ label: display, required: f.required, reason: f.required ? "No approved answer for this question" : "Optional, no approved answer" });
      continue;
    }
    if (f.kind === "select" || f.kind === "radio") {
      const option = optionFor(answer.body, f.options);
      if (!option) {
        left.push({ label: display, required: f.required, reason: `Your approved answer doesn't match one of the choices` });
        continue;
      }
      steps.push({ key: f.key, label: display, kind: f.kind, value: option.label, source: `answer:${answer.id}`, optionKey: option.key });
    } else if (f.kind === "checkbox") {
      if (/^yes\b/i.test(answer.body.trim())) steps.push({ key: f.key, label: display, kind: f.kind, value: "yes", source: `answer:${answer.id}` });
      else left.push({ label: display, required: f.required, reason: "Checkbox: tick it yourself if it applies" });
    } else if (f.kind === "number") {
      const n = /-?\d+(\.\d+)?/.exec(answer.body)?.[0];
      if (n) steps.push({ key: f.key, label: display, kind: f.kind, value: n, source: `answer:${answer.id}` });
      else left.push({ label: display, required: f.required, reason: "Your approved answer has no number" });
    } else {
      steps.push({ key: f.key, label: display, kind: f.kind, value: answer.body, source: `answer:${answer.id}` });
    }
    usedAnswers.add(answer.id);
  }
  left.sort((a, b) => Number(b.required) - Number(a.required));
  return { steps, left };
}

// --- form address --------------------------------------------------------------------

export type Ats = "greenhouse" | "lever" | "ashby" | "other";

export function atsOf(url: string): Ats {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "other";
  }
  if (/(^|\.)greenhouse\.io$/.test(host)) return "greenhouse";
  if (/(^|\.)lever\.co$/.test(host)) return "lever";
  if (/(^|\.)ashbyhq\.com$/.test(host)) return "ashby";
  return "other";
}

/** Where the form itself is: Lever's "/apply", Ashby's "/application"; others as given. */
export function formUrl(url: string): string {
  const ats = atsOf(url);
  const u = new URL(url);
  u.hash = "";
  if (ats === "lever" && /^\/[^/]+\/[0-9a-f-]{36}\/?$/i.test(u.pathname)) u.pathname = `${u.pathname.replace(/\/$/, "")}/apply`;
  if (ats === "ashby" && /^\/[^/]+\/[0-9a-f-]{36}\/?$/i.test(u.pathname)) u.pathname = `${u.pathname.replace(/\/$/, "")}/application`;
  return u.toString();
}

/** "Priya Sharma" → first "Priya", last "Sharma"; one word → first only. */
export function splitName(full: string | null | undefined): { first: string | null; last: string | null } {
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { first: null, last: null };
  if (parts.length === 1) return { first: parts[0], last: null };
  return { first: parts.slice(0, -1).join(" "), last: parts.at(-1)! };
}

/** A file name for the résumé upload: "Priya-Sharma-Resume.pdf". */
export function resumeFileName(full: string | null | undefined): string {
  const base = (full ?? "").normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-");
  return `${base || "Resume"}${base ? "-Resume" : ""}.pdf`;
}

// --- snapshot ------------------------------------------------------------------------

export type CapturedField = { label: string; name: string; type: string; value: string };

/** Attaches where each captured value came from, by matching it to the fill plan. */
export function snapshotFields(captured: CapturedField[], plan: FillPlan): (CapturedField & { source: string })[] {
  return captured.map((c) => {
    const step = plan.steps.find((s) => s.label === c.label || (s.kind !== "file" && s.value === c.value && c.value !== ""));
    const changed = step && step.kind !== "file" && step.kind !== "select" && step.kind !== "radio" && step.value !== c.value;
    return { ...c, source: step ? (changed ? `${step.source} (edited by you)` : step.source) : c.value ? "you" : "empty" };
  });
}
