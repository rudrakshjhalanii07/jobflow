import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { collectAll, type SourceResult } from "@/lib/collectors/collect";
import { loadEligibilityProfile } from "@/lib/eligibility/service";
import type { NormalizedJobInput } from "@/lib/ingestion/schema";
import { loadMatcher } from "@/lib/matching/service";
import type { Database } from "@/lib/supabase/database.types";
import { parseBoardKey } from "./ats";
import { pool, resolveLead } from "./resolve";
import { screenJob } from "./screen";
import {
  ensureHnSource,
  leadFromRow,
  loadDormantDue,
  loadDueLeads,
  saveLeadResolution,
  upsertBoard,
  type BoardOutcome,
} from "./store";
import { verifyBoard, type FoundVia } from "./verify";
import { newWebContext } from "./web";

type Db = SupabaseClient<Database>;

export type DiscoveryReport = {
  hn: SourceResult | null;
  leads: { checked: number; resolved: number; noBoard: number; failed: number; remaining: boolean };
  boards: BoardOutcome[];
  dormantRechecked: number;
  requests: number;
};

export type DiscoverOptions = {
  /** Epoch ms after which no new lead is started. */
  deadline: number;
  /** Leads per run (the daily job keeps within the function's time limit). */
  leadLimit?: number;
  concurrency?: number;
  fetch?: typeof fetch;
};

/**
 * One discovery pass for one user:
 *   1. collect HN hiring posts (jobs + company leads), through the normal
 *      collector, so they are screened, deduplicated and matched like any job;
 *   2. resolve due leads to ATS boards (post links, careers pages, guesses);
 *   3. verify each board and apply the activation policy;
 *   4. re-check dormant boards monthly.
 * Newly active boards are collected by the next collection run.
 * Idempotent: boards are unique per user, leads are re-checked on a schedule.
 */
export async function discoverForUser(db: Db, userId: string, options: DiscoverOptions): Promise<DiscoveryReport> {
  const f = options.fetch ?? fetch;
  const report: DiscoveryReport = {
    hn: null,
    leads: { checked: 0, resolved: 0, noBoard: 0, failed: 0, remaining: false },
    boards: [],
    dormantRechecked: 0,
    requests: 0,
  };

  const hnSource = await ensureHnSource(db, userId);
  if (hnSource.status === "active") {
    const [hn] = await collectAll(db, userId, { trigger: "schedule", configId: hnSource.id, deadline: options.deadline, fetch: f });
    report.hn = hn ?? null;
  }

  const matcher = await loadMatcher(db, userId);
  const profile = await loadEligibilityProfile(db, userId);
  const screen = (j: NormalizedJobInput) => screenJob(j, matcher, profile);
  const web = newWebContext(f, 8_000);

  const limit = options.leadLimit ?? 500;
  const due = await loadDueLeads(db, userId, limit + 1);
  report.leads.remaining = due.length > limit;
  await pool(due.slice(0, limit), options.concurrency ?? 6, options.deadline, async (row) => {
    report.leads.checked++;
    try {
      const resolution = await resolveLead(leadFromRow(row), web, screen);
      for (const b of resolution.boards) {
        const outcome = await upsertBoard(db, userId, resolution.lead, b);
        if (outcome) report.boards.push(outcome);
      }
      await saveLeadResolution(db, row, resolution);
      if (resolution.outcome === "resolved") report.leads.resolved++;
      else report.leads.noBoard++;
    } catch (e) {
      report.leads.failed++;
      await saveLeadResolution(db, row, { error: e instanceof Error ? e.message : String(e) });
    }
  });
  if (report.leads.checked < Math.min(due.length, limit)) report.leads.remaining = true;

  // Dormant and rejected boards: re-verify monthly. A dormant one may have
  // opened a relevant role; a rejected one may qualify to be suggested again.
  if (Date.now() < options.deadline) {
    for (const row of await loadDormantDue(db, userId, 50)) {
      if (Date.now() > options.deadline) break;
      const ref = row.board_key ? parseBoardKey(row.board_key) : null;
      if (!ref) continue;
      const config = (row.config ?? {}) as Record<string, string>;
      const dv = (row.discovered_via ?? {}) as { method?: string; url?: string; lead?: string; lead_evidence?: string };
      const name = config.companyName ?? dv.lead ?? ref.slug;
      const via: FoundVia =
        dv.method === "careers_page"
          ? { method: "careers_page", url: dv.url ?? "", companySite: "" }
          : dv.method === "hn_post"
            ? { method: "hn_post", url: dv.url ?? "", postedByCompany: true }
            : { method: "slug_guess", url: null };
      const v = await verifyBoard(ref, { name }, via, { fetch: f, timeoutMs: 16_000 }, screen);
      report.dormantRechecked++;
      const lead = { name, ats: [ref], evidenceUrl: dv.lead_evidence ?? "", source: "hn" as const, postedByCompany: true, contacts: { emails: [] } };
      const outcome = await upsertBoard(db, userId, lead, v.decision === "discard" ? { ...v, decision: "dormant" } : v);
      if (outcome && outcome.change !== "refreshed" && outcome.change !== "kept") report.boards.push(outcome);
    }
  }

  report.requests = web.requests;
  return report;
}
