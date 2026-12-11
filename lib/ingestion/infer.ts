import type { EmploymentType, WorkplaceType } from "@/lib/domain";

// Best-effort extraction of structured fields from free text. Used only to
// fill gaps: values a source provides explicitly always win.

const NUM = "(\\d{1,2}(?:\\.\\d)?)";
const YRS = "(?:years?|yrs?)";

const RANGE = new RegExp(`${NUM}\\s*\\+?\\s*(?:-|–|—|to)\\s*${NUM}\\s*\\+?\\s*${YRS}`, "i");
const PLUS = new RegExp(`${NUM}\\s*\\+\\s*${YRS}`, "i");
const MIN = new RegExp(`(?:minimum|at least|min\\.?)\\s*(?:of\\s*)?${NUM}\\s*${YRS}`, "i");
const PLAIN = new RegExp(
  `${NUM}\\s*${YRS}\\s*(?:of\\s*)?(?:professional\\s*|relevant\\s*|industry\\s*|hands-on\\s*|commercial\\s*|work\\s*)?experience`,
  "i",
);

export function inferExperience(text: string | null | undefined): { min: number; max: number | null } | null {
  if (!text) return null;
  const range = text.match(RANGE);
  if (range) {
    const a = Number(range[1]);
    const b = Number(range[2]);
    if (a <= b && b <= 30) return { min: a, max: b };
  }
  for (const re of [PLUS, MIN, PLAIN]) {
    const m = text.match(re);
    if (m) {
      const n = Number(m[1]);
      if (n <= 30) return { min: n, max: null };
    }
  }
  return null;
}

/**
 * `short` is the location and title, where a bare "Remote" is reliable.
 * `body` is the description, where only explicit phrases count
 * ("remote teammates" says nothing about the role itself).
 */
export function inferWorkplaceType(short: string | null | undefined, body?: string | null): WorkplaceType | null {
  const s = (short ?? "").toLowerCase();
  const b = (body ?? "").toLowerCase();
  if (/\bhybrid\b/.test(s)) return "hybrid";
  if (/\b(remote|anywhere|worldwide|work from home|wfh)\b/.test(s)) return "remote";
  if (/\b(on-?site|in[- ]office)\b/.test(s)) return "onsite";
  if (/\b5 days (a|per) week in (the )?office\b/.test(b)) return "onsite";
  if (/\bhybrid (role|position|work|model|setup|schedule|working)\b|\bthis is a hybrid\b|\bdays? (a|per) week in (the )?office\b/.test(b)) return "hybrid";
  if (/\b(fully remote|100% remote|remote[- ]first|remote position|remote role|this role is remote|work from anywhere|work remotely from)\b/.test(b)) return "remote";
  if (/\b(on-?site role|on-?site position|work from office|wfo|fully on-?site|5 days (a|per) week in (the )?office)\b/.test(b)) return "onsite";
  return null;
}

export function inferEmploymentType(...texts: (string | null | undefined)[]): EmploymentType | null {
  const t = texts.filter(Boolean).join("\n").toLowerCase();
  if (!t) return null;
  if (/\bintern(ship)?\b/.test(t)) return "internship";
  if (/\bfreelanc(e|er|ing)\b/.test(t)) return "freelance";
  // An ongoing independent-contractor engagement, not a fixed-term contract.
  // Only unambiguous phrases: "candidates abroad are hired as contractors"
  // in a full-time posting is an eligibility signal, not the arrangement.
  if (/\b(independent contractor|contractor (role|position|agreement|engagement|basis)|on a contractor basis|1099 contractor)\b/.test(t)) return "contractor";
  if (/\b(contract(or)?|contract-to-hire|c2h|fixed[- ]term)\b/.test(t)) return "contract";
  if (/\bpart[- ]time\b/.test(t)) return "part_time";
  if (/\bfull[- ]time\b|\bpermanent\b/.test(t)) return "full_time";
  return null;
}

/** Strip HTML to readable text, keeping line structure for section detection. */
export function htmlToText(html: string): string {
  return html
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*li[^>]*>/gi, "\n- ")
    .replace(/<\s*\/\s*(p|div|ul|ol|h[1-6]|tr|section)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}
