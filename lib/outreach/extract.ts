import { isRobotAddress } from "@/lib/mail/match";

// Emails written in a job posting: a free, public signal of whom to write to.
// Pure. Only addresses the posting itself shows; nothing is guessed.

export type PostingEmail = { email: string; generic: boolean; context: string };

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const NOT_CONTACT = /^(privacy|legal|gdpr|dpo|accommodations?|accessibility|abuse|security|unsubscribe|billing|press|media|sales|investors?|example|test|your\.?name|name|email)([._+-].*)?@/i;

/**
 * Addresses in a posting a person could write to, with the sentence around
 * each. Careers inboxes (jobs@, careers@) are kept but marked generic;
 * privacy, legal and accommodation inboxes are dropped.
 */
export function postingEmails(text: string | null | undefined): PostingEmail[] {
  if (!text) return [];
  const out = new Map<string, PostingEmail>();
  for (const m of text.matchAll(EMAIL)) {
    const email = m[0].replace(/\.+$/, "").toLowerCase();
    if (NOT_CONTACT.test(email) || /\.(png|jpe?g|gif|svg|webp)$/.test(email) || out.has(email)) continue;
    const start = Math.max(0, (m.index ?? 0) - 100);
    const context = text
      .slice(start, (m.index ?? 0) + m[0].length + 60)
      .replace(/\s+/g, " ")
      .trim();
    out.set(email, { email, generic: isRobotAddress(email), context });
  }
  return [...out.values()].slice(0, 10);
}
