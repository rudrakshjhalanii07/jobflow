// When a board the owner rejected comes back to the review queue.
//
// The owner's rule (2026-12-10): a rejected board is suggested again only on
// new evidence or materially different roles. A rejected board's stored
// `discovered_via` is never updated while it stays rejected, so it is the
// evidence and the roles the owner rejected. A re-check compares against it:
//
// - nothing relevant and open now: stays rejected;
// - new evidence: an identity signal the rejected board lacked (the
//   company's own site or post now links it, or the board's name now
//   matches the company);
// - materially different roles: a relevant role open to the owner in a
//   different place (other countries, or remote where the rejected roles
//   were on-site), or with a better eligibility verdict. A new title in the
//   same office is not different: the reason for rejecting still applies.
//
// It only ever goes back to review, never to active: the owner decides
// again. Pure.

import { findPlaces } from "@/lib/eligibility/geo";
import type { Verification } from "./verify";

export type RejectedSnapshot = {
  signals?: { ownership?: string | null; name?: string | null } | null;
  examples?: { title?: string; location?: string | null; eligibility?: string | null }[] | null;
};

type Role = { title: string; location: string | null; remote: boolean; eligibility: string | null };

const ELIGIBILITY_RANK: Record<string, number> = { eligible: 3, likely: 2, unclear: 1 };
const REMOTE = /\bremote\b/i;

/** Where a role is: remote or not, and which countries. "?" when no country is known. */
export function placeSignature(role: { location: string | null; remote: boolean }): string {
  const countries = [...findPlaces(role.location).countries].sort();
  const where = countries.length ? countries.join(",") : (role.location ?? "").trim().toLowerCase() || "?";
  return `${role.remote ? "remote" : "onsite"}:${where}`;
}

function rolesOf(v: Verification): Role[] {
  return v.screened
    .filter((s) => s.screening?.strong)
    .map((s) => {
      const location = (s.job.location as string | undefined) ?? null;
      return {
        title: String(s.job.title),
        location,
        // The same test as for the rejected roles, whose stored examples keep only the location text.
        remote: REMOTE.test(location ?? ""),
        eligibility: s.screening?.eligibility ?? null,
      };
    });
}

/** Why a rejected board should be suggested again, or null to keep it rejected. */
export function resurfaceReason(snapshot: RejectedSnapshot | null | undefined, v: Verification): string | null {
  if (!v.live || v.strong === 0) return null;
  const before = snapshot ?? {};

  if (!before.signals?.ownership && v.signals.ownership) return `New evidence: ${v.signals.ownership}`;
  if (!before.signals?.name && v.signals.name) return `New evidence: ${v.signals.name}`;

  const rejected = (before.examples ?? []).map((e) => ({
    location: e.location ?? null,
    remote: REMOTE.test(e.location ?? ""),
    eligibility: e.eligibility ?? null,
  }));
  // Nothing recorded about what was rejected: don't guess.
  if (rejected.length === 0) return null;
  const places = new Set(rejected.map(placeSignature));
  const best = Math.max(...rejected.map((r) => ELIGIBILITY_RANK[r.eligibility ?? ""] ?? 0));

  for (const role of rolesOf(v)) {
    const where = role.location ?? (role.remote ? "Remote" : "no location");
    if (!places.has(placeSignature(role))) return `Different role: "${role.title}" (${where}), not where the rejected roles were`;
    if ((ELIGIBILITY_RANK[role.eligibility ?? ""] ?? 0) > best) return `Different role: "${role.title}" (${where}) is ${role.eligibility} for you`;
  }
  return null;
}
