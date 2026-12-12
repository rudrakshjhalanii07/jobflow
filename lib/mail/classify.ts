// Reads what an email about an application says. Pure and deterministic:
// phrases, not a model. Each outcome carries the sentence it came from, so
// the owner sees why JobFlow suggests something.

export const MAIL_KINDS = ["received", "rejection", "interview", "assessment", "offer", "reply", "other"] as const;
export type MailKind = (typeof MAIL_KINDS)[number];

export const MAIL_KIND_LABELS: Record<MailKind, string> = {
  received: "Application received",
  rejection: "Rejection",
  interview: "Interview",
  assessment: "Assessment",
  offer: "Offer",
  reply: "Reply",
  other: "Other",
};

type Rule = { kind: Exclude<MailKind, "reply" | "other">; patterns: RegExp[] };

// Order matters: a rejection often thanks you for applying, an offer email may
// mention a final interview, an assessment invite may mention the interview
// that follows. The first kind with a hit wins.
const RULES: Rule[] = [
  {
    kind: "rejection",
    patterns: [
      /\bunfortunately\b[^.!?\n]{0,160}\b(not|won't|will not|unable|decided|other candidates?|another candidate|filled|move forward|proceed|progress)/i,
      /\b(not|won't|will not) (be )?(moving|move|proceeding|proceed|progressing|progress|going) (forward|ahead|further)\b/i,
      /\bdecided (not )?to (move forward|proceed|pursue|go ahead) with (other|another|different)\b/i,
      /\bpursue other candidates\b/i,
      /\bregret to inform\b/i,
      /\b(position|role|vacancy) has (now )?been filled\b/i,
      /\bnot (been )?selected\b/i,
      /\bnot (a|the right) (fit|match)\b[^.!?\n]{0,60}\b(at this time|for this role|right now)\b/i,
      /\bwe (have|will) (decided|decide) not to\b/i,
      /\bother candidates whose (experience|skills|background|profiles?)\b/i,
    ],
  },
  {
    kind: "offer",
    patterns: [
      /\b(pleased|happy|delighted|excited|thrilled) to (extend|offer you|make you an offer)\b/i,
      /\bextend (you )?an offer\b/i,
      /\b(your|an|the) offer letter\b/i,
      /\bjob offer\b/i,
      /\boffer of employment\b/i,
    ],
  },
  {
    kind: "assessment",
    patterns: [
      /\b(hackerrank|codility|codesignal|testgorilla|hackerearth|coderbyte|codeinterview|devskiller|qualified\.io|karat)\b/i,
      /\btake[- ]home (assignment|exercise|test|challenge|task|project)\b/i,
      /\b(coding|technical|online|skills?) (assessment|challenge|test|exercise|assignment)\b/i,
      /\bcomplete (the|this|our|a) (assessment|assignment|challenge|test)\b/i,
    ],
  },
  {
    kind: "interview",
    patterns: [
      /\b(schedule|book|arrange|set up|organi[sz]e) (a|an|your|the|some) (time|call|chat|interview|meeting|conversation)\b/i,
      /\binvite you (to|for) (a|an|the) (interview|call|chat|conversation|meeting)\b/i,
      /\b(phone|video|technical|initial|first|intro(ductory)?|screening|hiring manager|onsite|final)[- ](interview|screen|call|round)\b/i,
      /\b(your|share your|what is your|let us know your) availability\b/i,
      /\bcalendly\.com\/|\bcal\.com\/|\bgoodtime\.io\b|\bmeetings\.hubspot\.com\b/i,
      /\binterview (with|invitation|invite|request)\b/i,
      /\bnext (step|round) (is|will be) (a|an) (call|interview|conversation)\b/i,
      /\b(like|love|want) to (speak|talk|chat) (with|to) you\b/i,
    ],
  },
  {
    kind: "received",
    patterns: [
      /\bthanks? (you )?for (applying|your application|your interest in)\b/i,
      /\b(we('ve| have)|we've) received your application\b/i,
      /\byour application (has been|was) (received|submitted)\b/i,
      /\bapplication (received|submitted|confirmation)\b/i,
      /\bwe('ll| will) (review|be reviewing) your (application|profile|resume|cv)\b/i,
    ],
  },
];

export type MailReading = { kind: MailKind; quote: string | null };

/** The sentence around a match, trimmed for display. */
function sentenceAround(text: string, index: number, length: number): string {
  const before = text.lastIndexOf(".", index);
  const startNl = text.lastIndexOf("\n", index);
  const start = Math.max(before, startNl) + 1;
  const after = text.slice(index + length).search(/[.!?\n]/);
  const end = after < 0 ? text.length : index + length + after + 1;
  const s = text.slice(start, end).replace(/\s+/g, " ").trim();
  return s.length > 240 ? `${s.slice(0, 237)}…` : s;
}

/**
 * Drops the quoted thread under a reply ("On Tue, … wrote:", "> …") so an old
 * message's wording isn't read as the new one's.
 */
export function newPart(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*On .{4,200}wrote:\s*$/i.test(line) || /^-{2,}\s*Original Message\s*-{2,}/i.test(line) || /^\s*From: .+@.+/i.test(line)) break;
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  return out.join("\n");
}

/**
 * What an email says about an application, from its subject and new text.
 * `reply` is set by the caller (a reply on an outreach thread); this reads
 * only the words.
 */
export function classifyMail(input: { subject: string; text: string }): MailReading {
  const text = `${input.subject}\n${newPart(input.text).slice(0, 20_000)}`;
  for (const rule of RULES) {
    for (const p of rule.patterns) {
      const m = p.exec(text);
      if (m) return { kind: rule.kind, quote: sentenceAround(text, m.index, m[0].length) };
    }
  }
  return { kind: "other", quote: null };
}

/** The first characters of the new text, for display. Never the whole email. */
export function snippetOf(text: string, max = 300): string {
  const s = newPart(text).replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}
