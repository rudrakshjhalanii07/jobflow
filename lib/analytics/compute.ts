// Analytics over your own applications. Pure and unit-tested: every number
// comes from applications, their status history (activity_log, written by a
// database trigger) and offers. Nothing is estimated or filled in.

export type StatusInfo = { id: string; label: string; position: number; system_key: string | null; is_closed: boolean };
export type AppInput = {
  id: string;
  created_at: string;
  applied_at: string | null;
  status_id: string;
  channel: string | null;
  source: string | null;
  agency: boolean;
};
export type Transition = { application_id: string; to_status_id: string | null; created_at: string };

/** Stages that count as hearing back after applying. Rejection counts: it is an answer. */
const RESPONSE_KEYS = new Set(["assessment", "interview", "offer", "rejected"]);
const FUNNEL = ["applied", "responded", "interview", "offer"] as const;
export type FunnelStage = (typeof FUNNEL)[number];
export const FUNNEL_LABELS: Record<FunnelStage, string> = { applied: "Applied", responded: "Heard back", interview: "Interview", offer: "Offer" };

export type AppPath = {
  id: string;
  applied: boolean;
  appliedAt: string | null;
  responded: boolean;
  interview: boolean;
  offer: boolean;
  /** Days from applying to the first answer (assessment, interview, offer or rejection). */
  daysToResponse: number | null;
  channel: string | null;
  source: string | null;
  agency: boolean;
  currentKey: string | null;
  closed: boolean;
};

/**
 * Each application's path: the stages it has been in (from its history, plus
 * where it is now). A later open stage implies the earlier ones (an offer
 * after an interview you didn't record still counts as an interview).
 */
export function applicationPaths(apps: AppInput[], transitions: Transition[], statuses: StatusInfo[]): AppPath[] {
  const byId = new Map(statuses.map((s) => [s.id, s]));
  const pos = (key: string) => statuses.find((s) => s.system_key === key)?.position ?? null;
  const appliedPos = pos("applied");
  const interviewPos = pos("interview");
  const offerPos = pos("offer");
  const history = new Map<string, Transition[]>();
  for (const t of transitions) {
    const list = history.get(t.application_id) ?? [];
    list.push(t);
    history.set(t.application_id, list);
  }

  return apps.map((a) => {
    const visits = (history.get(a.id) ?? []).slice().sort((x, y) => x.created_at.localeCompare(y.created_at));
    const visited = [...visits.map((v) => (v.to_status_id ? byId.get(v.to_status_id) : undefined)), byId.get(a.status_id)].filter((s): s is StatusInfo => Boolean(s));
    const keys = new Set(visited.map((s) => s.system_key).filter(Boolean) as string[]);
    const furthestOpen = Math.max(-Infinity, ...visited.filter((s) => !s.is_closed).map((s) => s.position));
    const reached = (p: number | null) => p !== null && furthestOpen >= p;
    const offer = keys.has("offer") || reached(offerPos);
    const interview = offer || keys.has("interview") || reached(interviewPos);
    const applied = Boolean(a.applied_at) || keys.has("applied") || reached(appliedPos);
    const responded = applied && (interview || [...keys].some((k) => RESPONSE_KEYS.has(k)));

    // First answer after applying: the first visit to a response stage.
    const appliedMoment = a.applied_at ?? visits.find((v) => byId.get(v.to_status_id ?? "")?.system_key === "applied")?.created_at ?? null;
    const firstAnswer = visits.find((v) => {
      const s = byId.get(v.to_status_id ?? "");
      return s?.system_key && RESPONSE_KEYS.has(s.system_key) && (!appliedMoment || v.created_at >= appliedMoment.slice(0, 10));
    });
    const daysToResponse =
      appliedMoment && firstAnswer ? Math.max(0, Math.round((Date.parse(firstAnswer.created_at) - Date.parse(appliedMoment)) / 86_400_000)) : null;
    const current = byId.get(a.status_id);
    return {
      id: a.id,
      applied,
      appliedAt: a.applied_at,
      responded,
      interview: applied && interview,
      offer: applied && offer,
      daysToResponse,
      channel: a.channel,
      source: a.source,
      agency: a.agency,
      currentKey: current?.system_key ?? null,
      closed: current?.is_closed ?? false,
    };
  });
}

export type FunnelRow = { stage: FunnelStage; label: string; count: number; ofApplied: number | null };

export function funnel(paths: AppPath[]): FunnelRow[] {
  const applied = paths.filter((p) => p.applied).length;
  return FUNNEL.map((stage) => {
    const count = paths.filter((p) => p[stage]).length;
    return { stage, label: FUNNEL_LABELS[stage], count, ofApplied: applied ? count / applied : null };
  });
}

export type BreakdownRow = { key: string; applied: number; responded: number; interviews: number; offers: number };

/** Applied applications grouped by a key (source, channel…), most applied first. */
export function breakdown(paths: AppPath[], keyOf: (p: AppPath) => string): BreakdownRow[] {
  const rows = new Map<string, BreakdownRow>();
  for (const p of paths.filter((x) => x.applied)) {
    const key = keyOf(p);
    const r = rows.get(key) ?? { key, applied: 0, responded: 0, interviews: 0, offers: 0 };
    r.applied++;
    if (p.responded) r.responded++;
    if (p.interview) r.interviews++;
    if (p.offer) r.offers++;
    rows.set(key, r);
  }
  return [...rows.values()].sort((a, b) => b.applied - a.applied || a.key.localeCompare(b.key));
}

/** Monday (UTC) of the week a day falls in, as YYYY-MM-DD. */
export function weekStart(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const shift = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - shift);
  return d.toISOString().slice(0, 10);
}

/** Applications sent per week for the last `weeks` weeks, oldest first, empty weeks included. */
export function weekly(paths: AppPath[], now: Date, weeks = 12): { week: string; count: number }[] {
  const last = weekStart(now.toISOString());
  const out: { week: string; count: number }[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(`${last}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 7 * i);
    out.push({ week: d.toISOString().slice(0, 10), count: 0 });
  }
  const index = new Map(out.map((w, i) => [w.week, i]));
  for (const p of paths) {
    if (!p.appliedAt) continue;
    const i = index.get(weekStart(p.appliedAt));
    if (i !== undefined) out[i].count++;
  }
  return out;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function rate(part: number, whole: number): string {
  return whole ? `${Math.round((part / whole) * 100)}%` : "–";
}
