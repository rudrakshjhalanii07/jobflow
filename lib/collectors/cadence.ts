// Collection cadence and dormancy for boards. Pure; tested in discovery.test.ts.

export const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * Adaptive cadence (docs/ARCHITECTURE.md, "Board lifecycle"): a board with a
 * relevant posting open to the owner right now is collected every two hours,
 * one that had one in the last week every six, others daily. 30 days without
 * one makes a discovered board dormant (discovery re-checks it monthly).
 * Boards the owner added by hand, and HN, are never made dormant. Pure.
 */
export function nextCadence(input: {
  now: number;
  strongNow: number;
  lastYieldAt: string | null;
  verifiedAt: string | null;
  createdAt: string;
  sourceType: string;
}): { nextRunAt: string; dormant: boolean } {
  const lastYield = input.strongNow > 0 ? input.now : input.lastYieldAt ? Date.parse(input.lastYieldAt) : null;
  const wait = input.sourceType === "hn" ? 6 * HOUR : input.strongNow > 0 ? 2 * HOUR : lastYield && input.now - lastYield < 7 * DAY ? 6 * HOUR : DAY;
  const discovered = input.verifiedAt !== null;
  const since = lastYield ?? Date.parse(input.verifiedAt ?? input.createdAt);
  const dormant = discovered && input.sourceType !== "hn" && input.now - since > 30 * DAY;
  return { nextRunAt: new Date(input.now + wait).toISOString(), dormant };
}
