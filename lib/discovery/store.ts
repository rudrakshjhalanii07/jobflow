import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Tables } from "@/lib/supabase/database.types";
import { domainFromUrl, normalizeCompanyName } from "@/lib/ingestion/normalize";
import { boardKey, boardUrl, parseBoardKey, type AtsRef } from "./ats";
import type { LeadResolution } from "./resolve";
import type { Screening } from "./screen";
import { resurfaceReason, type RejectedSnapshot } from "./resurface";
import type { CompanyLead } from "./types";
import type { BoardStatus, FoundVia, Verification } from "./verify";

type Db = SupabaseClient<Database>;
const DAY = 86_400_000;
const CHUNK = 100;

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const leadKey = (name: string) => normalizeCompanyName(name) || name.toLowerCase().trim();

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

/** `links`: ATS short links written in that source (grnh.se), kept so the resolver can follow them. */
type Evidence = { source: string; url: string; posted_by_company: boolean; seen_at: string; links?: string[] };
type Contacts = { authors?: string[]; emails?: string[] };

/**
 * Record leads from a source. New companies are inserted as `new`; known ones
 * gain any new evidence, ATS links or contact signals (and a resolved lead
 * with a new ATS link is queued again). Nothing is removed.
 */
export async function upsertLeads(db: Db, userId: string, leads: CompanyLead[]): Promise<{ added: number; updated: number }> {
  const byKey = new Map<string, CompanyLead>();
  for (const l of leads) {
    const k = leadKey(l.name);
    if (!k) continue;
    const prev = byKey.get(k);
    if (!prev) byKey.set(k, { ...l, ats: [...l.ats], shortLinks: [...(l.shortLinks ?? [])] });
    else {
      prev.ats.push(...l.ats);
      prev.shortLinks = [...new Set([...(prev.shortLinks ?? []), ...(l.shortLinks ?? [])])];
      prev.website ??= l.website;
      prev.contacts = { author: prev.contacts.author ?? l.contacts.author, emails: [...prev.contacts.emails, ...l.contacts.emails] };
    }
  }
  const keys = [...byKey.keys()];
  const existing = new Map<string, Pick<Tables<"company_leads">, "id" | "ats_keys" | "evidence" | "contacts" | "website" | "status">>();
  for (const part of chunks(keys)) {
    const { data, error } = await db
      .from("company_leads")
      .select("id, normalized_name, ats_keys, evidence, contacts, website, status")
      .eq("user_id", userId)
      .in("normalized_name", part);
    if (error) throw new Error(`Could not read leads: ${error.message}`);
    for (const row of data) existing.set(row.normalized_name, row);
  }

  const now = new Date().toISOString();
  const inserts: Database["public"]["Tables"]["company_leads"]["Insert"][] = [];
  let updated = 0;
  for (const [k, lead] of byKey) {
    const links = [...new Set(lead.shortLinks ?? [])].slice(0, 5);
    const evidence: Evidence = {
      source: lead.source,
      url: lead.evidenceUrl,
      posted_by_company: lead.postedByCompany,
      seen_at: now,
      ...(links.length ? { links } : {}),
    };
    const atsKeys = [...new Set(lead.ats.map(boardKey))];
    const row = existing.get(k);
    if (!row) {
      inserts.push({
        user_id: userId,
        name: lead.name,
        normalized_name: k,
        website: lead.website ?? null,
        domain: domainFromUrl(lead.website),
        ats_keys: atsKeys,
        evidence: [evidence] as unknown as Json,
        contacts: { authors: lead.contacts.author ? [lead.contacts.author] : [], emails: [...new Set(lead.contacts.emails)] },
        status: "new",
      } as Database["public"]["Tables"]["company_leads"]["Insert"]);
      continue;
    }
    let oldEvidence = (Array.isArray(row.evidence) ? row.evidence : []) as unknown as Evidence[];
    const newEvidence = !oldEvidence.some((e) => e.url === evidence.url);
    // The same post seen before short links were recorded: add them to its entry (nothing else changes).
    const newLinks = !newEvidence && links.length > 0 && oldEvidence.some((e) => e.url === evidence.url && links.some((l) => !(e.links ?? []).includes(l)));
    if (newLinks) {
      oldEvidence = oldEvidence.map((e) => (e.url === evidence.url ? { ...e, links: [...new Set([...(e.links ?? []), ...links])].slice(0, 5) } : e));
    }
    const newAts = atsKeys.filter((a) => !row.ats_keys.includes(a));
    const c = (row.contacts ?? {}) as Contacts;
    const authors = [...new Set([...(c.authors ?? []), ...(lead.contacts.author ? [lead.contacts.author] : [])])];
    const emails = [...new Set([...(c.emails ?? []), ...lead.contacts.emails])];
    const newContacts = authors.length !== (c.authors ?? []).length || emails.length !== (c.emails ?? []).length;
    const newWebsite = !row.website && lead.website;
    if (!newEvidence && !newLinks && newAts.length === 0 && !newContacts && !newWebsite) continue;
    const patch: Database["public"]["Tables"]["company_leads"]["Update"] = { last_seen_at: now };
    if (newEvidence) patch.evidence = [...oldEvidence, evidence].slice(-20) as unknown as Json as NonNullable<Json>;
    else if (newLinks) patch.evidence = oldEvidence as unknown as Json as NonNullable<Json>;
    if (newAts.length) patch.ats_keys = [...row.ats_keys, ...newAts];
    if (newContacts) patch.contacts = { authors, emails };
    if (newWebsite) {
      patch.website = lead.website!;
      patch.domain = domainFromUrl(lead.website);
    }
    // New board links, short links to follow or a site to scan: look again soon.
    if ((newAts.length || newLinks || newWebsite) && row.status !== "new") patch.next_check_at = now;
    const { error } = await db.from("company_leads").update(patch).eq("id", row.id);
    if (error) console.error("[discovery] lead update failed", error.message);
    else updated++;
  }
  for (const part of chunks(inserts)) {
    const { error } = await db.from("company_leads").upsert(part, { onConflict: "user_id,normalized_name", ignoreDuplicates: true });
    if (error) throw new Error(`Could not store leads: ${error.message}`);
  }
  return { added: inserts.length, updated };
}

type LeadRow = Tables<"company_leads">;

/** Leads to resolve now: never checked, or due for a re-check. */
export async function loadDueLeads(db: Db, userId: string, limit: number): Promise<LeadRow[]> {
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("company_leads")
    .select("*")
    .eq("user_id", userId)
    .or(`status.eq.new,next_check_at.lte.${now}`)
    .order("last_checked_at", { ascending: true, nullsFirst: true })
    .order("first_seen_at", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`Could not load leads: ${error.message}`);
  return data;
}

export function leadFromRow(row: LeadRow): CompanyLead {
  const evidence = (Array.isArray(row.evidence) ? row.evidence : []) as unknown as Evidence[];
  const last = evidence[evidence.length - 1];
  const contacts = (row.contacts ?? {}) as Contacts;
  return {
    name: row.name,
    website: row.website ?? undefined,
    ats: row.ats_keys.map(parseBoardKey).filter((r): r is AtsRef => r !== null),
    shortLinks: [...new Set(evidence.flatMap((e) => e.links ?? []))].slice(0, 5),
    evidenceUrl: last?.url ?? "",
    source: last?.source === "linkedin_alert" ? "linkedin_alert" : "hn",
    postedByCompany: evidence.some((e) => e.posted_by_company),
    contacts: { author: contacts.authors?.[0], emails: contacts.emails ?? [] },
  };
}

export async function saveLeadResolution(db: Db, row: LeadRow, r: LeadResolution | { error: string }) {
  const now = Date.now();
  const failed = "error" in r;
  const patch: Database["public"]["Tables"]["company_leads"]["Update"] = {
    status: failed ? "failed" : r.outcome,
    attempts: row.attempts + 1,
    last_checked_at: new Date(now).toISOString(),
    // Re-check monthly for new boards; a failure (timeout, site down) tomorrow.
    next_check_at: new Date(now + (failed ? 1 : 30) * DAY).toISOString(),
    resolution: failed
      ? { error: r.error }
      : ({
          steps: r.steps,
          boards: r.boards.map((b) => ({ key: b.key, decision: b.decision, postings: b.postings, strong: b.strong, reasons: b.reasons })),
        } as Json),
    ...(failed ? {} : { board_keys: r.boards.filter((b) => b.decision !== "discard").map((b) => b.key) }),
  };
  const { error } = await db.from("company_leads").update(patch).eq("id", row.id);
  if (error) console.error("[discovery] lead save failed", error.message);
}

// ---------------------------------------------------------------------------
// Boards (source_configs)
// ---------------------------------------------------------------------------

const RANK: Record<string, number> = { dormant: 1, review: 2, active: 3 };

async function ensureCompany(db: Db, userId: string, name: string, website?: string | null): Promise<string | null> {
  const normalized = leadKey(name);
  const found = await db.from("companies").select("id").eq("user_id", userId).eq("normalized_name", normalized).maybeSingle();
  if (found.data) return found.data.id;
  const ins = await db
    .from("companies")
    .insert({ user_id: userId, name, normalized_name: normalized, website: website ?? null, domain: domainFromUrl(website ?? undefined) })
    .select("id")
    .single();
  if (ins.data) return ins.data.id;
  const again = await db.from("companies").select("id").eq("user_id", userId).eq("normalized_name", normalized).maybeSingle();
  return again.data?.id ?? null;
}

function viaJson(v: Verification, via: FoundVia | null, lead: CompanyLead): Json {
  return {
    method: via?.method ?? null,
    url: via?.url ?? null,
    lead: lead.name,
    lead_evidence: lead.evidenceUrl,
    board_url: boardUrl(v.ref),
    board_name: v.boardName,
    signals: v.signals,
    reasons: v.reasons,
    examples: v.examples,
  } as Json;
}

export type BoardOutcome = { key: string; status: BoardStatus; change: "created" | "upgraded" | "refreshed" | "kept" | "resurfaced"; reason?: string };

/**
 * Store a verified board. Never touches a board the owner paused, never
 * lowers a board's status (active > review > dormant). A rejected board
 * stays rejected unless it has new evidence or materially different roles
 * (`resurfaceReason`); then it goes back to review, never further. Its stored
 * evidence is what the owner rejected, so it is not refreshed while rejected.
 */
export async function upsertBoard(db: Db, userId: string, lead: CompanyLead, v: Verification): Promise<BoardOutcome | null> {
  if (v.decision === "discard") return null;
  const status = v.decision;
  const via: FoundVia | null = v.signals.ownership?.startsWith("Linked from the company's own site")
    ? { method: "careers_page", url: v.signals.ownership.match(/\((.*)\)$/)?.[1] ?? "", companySite: lead.website ?? "" }
    : v.signals.ownership
      ? { method: "hn_post", url: lead.evidenceUrl, postedByCompany: true }
      : { method: "slug_guess", url: null };
  const now = new Date().toISOString();

  const { data: existing, error } = await db
    .from("source_configs")
    .select("id, status, discovered_via")
    .eq("user_id", userId)
    .eq("board_key", v.key)
    .maybeSingle();
  if (error) throw new Error(`Could not read board ${v.key}: ${error.message}`);

  const common = {
    confidence: v.confidence,
    discovered_via: viaJson(v, via, lead),
    verified_at: now,
    stats: { postings: v.postings, relevant_and_open: v.strong, kept: v.kept, checked_at: now } as NonNullable<Json>,
    ...(v.strong > 0 ? { last_yield_at: now } : {}),
  };

  if (!existing) {
    const companyId = await ensureCompany(db, userId, lead.name, lead.website);
    const { error: insError } = await db.from("source_configs").insert({
      user_id: userId,
      source_type: v.ref.type,
      name: `${lead.name} (${v.ref.type})`.slice(0, 200),
      config: v.config,
      board_key: v.key,
      company_id: companyId,
      status,
      ...common,
    });
    if (insError) {
      // Same display name already used by another board of this company and type.
      if (insError.code === "23505") {
        const retry = await db.from("source_configs").insert({
          user_id: userId,
          source_type: v.ref.type,
          name: `${lead.name} (${v.key})`.slice(0, 200),
          config: v.config,
          board_key: v.key,
          company_id: companyId,
          status,
          ...common,
        });
        if (retry.error) throw new Error(`Could not store board ${v.key}: ${retry.error.message}`);
      } else throw new Error(`Could not store board ${v.key}: ${insError.message}`);
    }
    return { key: v.key, status, change: "created" };
  }

  if (existing.status === "paused") return { key: v.key, status: existing.status as BoardStatus, change: "kept" };
  if (existing.status === "rejected") {
    const reason = resurfaceReason(existing.discovered_via as RejectedSnapshot | null, v);
    if (!reason) {
      // Only the re-check bookkeeping changes; the rejected evidence and the decision stay.
      const { error: upError } = await db.from("source_configs").update({ verified_at: now, stats: common.stats }).eq("id", existing.id);
      if (upError) throw new Error(`Could not update board ${v.key}: ${upError.message}`);
      return { key: v.key, status: existing.status as BoardStatus, change: "kept" };
    }
    const rejected = existing.discovered_via as { examples?: unknown; signals?: unknown } | null;
    const { error: upError } = await db
      .from("source_configs")
      .update({
        ...common,
        status: "review",
        discovered_via: { ...(common.discovered_via as Record<string, Json>), resurfaced: { reason, at: now, rejected: { examples: rejected?.examples ?? null, signals: rejected?.signals ?? null } } } as Json,
      })
      .eq("id", existing.id)
      .eq("status", "rejected");
    if (upError) throw new Error(`Could not update board ${v.key}: ${upError.message}`);
    await db.from("activity_log").insert({
      user_id: userId,
      entity_type: "source",
      entity_id: existing.id,
      action: "source.resurfaced",
      details: { from: "rejected", to: "review", board_key: v.key, reason },
    });
    return { key: v.key, status: "review", change: "resurfaced", reason };
  }
  const upgrade = (RANK[status] ?? 0) > (RANK[existing.status] ?? 0);
  const { error: upError } = await db
    .from("source_configs")
    .update({ ...common, ...(upgrade ? { status, next_run_at: null } : {}) })
    .eq("id", existing.id);
  if (upError) throw new Error(`Could not update board ${v.key}: ${upError.message}`);
  return { key: v.key, status: upgrade ? status : (existing.status as BoardStatus), change: upgrade ? "upgraded" : "refreshed" };
}

/** The HN source: created for the owner on first discovery. Respects a pause. */
export async function ensureHnSource(db: Db, userId: string): Promise<{ id: string; status: string }> {
  const key = "hn:whoishiring";
  const found = await db.from("source_configs").select("id, status").eq("user_id", userId).eq("board_key", key).maybeSingle();
  if (found.data) return found.data;
  const ins = await db
    .from("source_configs")
    .insert({
      user_id: userId,
      source_type: "hn",
      name: "Hacker News hiring posts",
      config: {},
      board_key: key,
      status: "active",
      confidence: "high",
      discovered_via: { method: "built_in", url: "https://news.ycombinator.com/submitted?id=whoishiring" },
    })
    .select("id, status")
    .single();
  if (ins.error) throw new Error(`Could not create the HN source: ${ins.error.message}`);
  return ins.data;
}

/**
 * Dormant and rejected boards verified more than 30 days ago: re-check them
 * (a dormant one may have opened a relevant role; a rejected one may now
 * qualify to be suggested again).
 */
export async function loadDormantDue(db: Db, userId: string, limit: number) {
  const cutoff = new Date(Date.now() - 30 * DAY).toISOString();
  const { data, error } = await db
    .from("source_configs")
    .select("id, board_key, config, company_id, discovered_via")
    .eq("user_id", userId)
    .in("status", ["dormant", "rejected"])
    .not("board_key", "is", null)
    .lte("verified_at", cutoff)
    .limit(limit);
  if (error) throw new Error(`Could not load dormant boards: ${error.message}`);
  return data;
}

// ---------------------------------------------------------------------------
// Screened postings
// ---------------------------------------------------------------------------

/** Screen keys of postings already screened out, by external id. */
export async function knownScreened(db: Db, userId: string, source: string, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const part of chunks([...new Set(ids)])) {
    const { data, error } = await db
      .from("screened_postings")
      .select("external_id, screen_key")
      .eq("user_id", userId)
      .eq("source", source)
      .in("external_id", part);
    if (error) {
      console.error("[screen] lookup failed", error.message);
      continue;
    }
    for (const r of data) out.set(r.external_id, r.screen_key);
  }
  return out;
}

export async function touchScreened(db: Db, userId: string, source: string, ids: string[]) {
  const now = new Date().toISOString();
  for (const part of chunks(ids)) {
    const { error } = await db.from("screened_postings").update({ last_seen_at: now }).eq("user_id", userId).eq("source", source).in("external_id", part);
    if (error) console.error("[screen] touch failed", error.message);
  }
}

export type ScreenedRow = {
  source: string;
  externalId: string;
  canonicalUrl: string | null;
  companyName: string;
  title: string;
  location: string | null;
  screening: Screening;
};

/** Record screened-out postings (insert or refresh; first_seen_at is kept). */
export async function recordScreened(db: Db, userId: string, configId: string | null, key: string, rows: ScreenedRow[]) {
  const now = new Date().toISOString();
  for (const part of chunks(rows)) {
    const { error } = await db.from("screened_postings").upsert(
      part.map((r) => ({
        user_id: userId,
        source: r.source,
        external_id: r.externalId,
        source_config_id: configId,
        canonical_url: r.canonicalUrl,
        company_name: r.companyName.slice(0, 200),
        title: r.title.slice(0, 300),
        location: r.location?.slice(0, 300) ?? null,
        relevance: r.screening.relevance,
        eligibility: r.screening.eligibility,
        reasons: r.screening.reasons,
        screen_key: key,
        last_seen_at: now,
        screened_at: now,
      })),
      { onConflict: "user_id,source,external_id" },
    );
    if (error) console.error("[screen] record failed", error.message);
  }
}

