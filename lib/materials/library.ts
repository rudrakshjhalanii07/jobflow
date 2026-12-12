// Matching questions against the answer library. No dependencies, so the
// browser can suggest library answers as you type.


const STOP = new Set(["a", "an", "the", "your", "you", "do", "are", "is", "what", "how", "to", "in", "of", "for", "this", "we", "us", "our", "with", "and", "or", "please", "tell", "about", "describe"]);
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w && !STOP.has(w)));

/** How alike two questions are, 0..1 (shared content words). */
export function questionSimilarity(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / Math.min(wa.size, wb.size);
}

/** Library answers for a question, best first; only fairly close ones. */
export function libraryMatches<T extends { question: string | null }>(question: string, library: T[], min = 0.5): T[] {
  return library
    .map((item) => ({ item, s: questionSimilarity(question, item.question ?? "") }))
    .filter((x) => x.s >= min)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.item);
}
