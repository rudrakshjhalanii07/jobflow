// Applications: URL state for the board and table, validation for every
// write, and the small rules around statuses. Pure and unit-tested.

import { z } from "zod";
import { one, parsePaging, type Paging, type SearchParams } from "@/lib/list-params";

// --- list state (shared by the Kanban board and the table) ------------------

export const APPLICATION_SORTS = ["updated", "created", "applied", "company", "status", "follow_up", "interview"] as const;
export type ApplicationSort = (typeof APPLICATION_SORTS)[number];
export const APPLICATION_SORT_LABELS: Record<ApplicationSort, string> = {
  updated: "Recently updated",
  created: "Recently created",
  applied: "Date applied",
  company: "Company (A–Z)",
  status: "Pipeline order",
  follow_up: "Next follow-up",
  interview: "Next interview",
};

export const APPLICATION_VIEWS = ["board", "table"] as const;
export type ApplicationView = (typeof APPLICATION_VIEWS)[number];

/** open = statuses not marked closed; closed = Rejected, Withdrawn, Archived and custom closed ones. */
export const APPLICATION_STAGES = ["open", "closed", "all"] as const;
export type ApplicationStage = (typeof APPLICATION_STAGES)[number];

export const applicationFiltersSchema = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  status: z.uuid().optional().catch(undefined),
  stage: z.enum(APPLICATION_STAGES).optional().catch(undefined),
  /** Only applications with a pending follow-up due on or before today. */
  due: z.literal("1").optional().catch(undefined),
});
export type ApplicationFilters = z.infer<typeof applicationFiltersSchema>;

export type ApplicationListState = {
  filters: ApplicationFilters;
  sort: ApplicationSort;
  view: ApplicationView;
  paging: Paging;
};

export function parseApplicationListState(params: SearchParams): ApplicationListState {
  const filters = applicationFiltersSchema.parse({
    q: one(params, "q"),
    status: one(params, "status"),
    stage: one(params, "stage"),
    due: one(params, "due"),
  });
  const sort = one(params, "sort");
  const view = one(params, "view");
  return {
    filters,
    sort: (APPLICATION_SORTS as readonly string[]).includes(sort ?? "") ? (sort as ApplicationSort) : "updated",
    view: (APPLICATION_VIEWS as readonly string[]).includes(view ?? "") ? (view as ApplicationView) : "board",
    paging: parsePaging(params),
  };
}

export function applicationStateParams(state: ApplicationListState): Record<string, string | undefined> {
  const f = state.filters;
  return {
    q: f.q,
    status: f.status,
    stage: f.stage,
    due: f.due,
    sort: state.sort === "updated" ? undefined : state.sort,
    view: state.view === "board" ? undefined : state.view,
    per: state.paging.perPage === 25 ? undefined : String(state.paging.perPage),
    page: state.paging.page === 1 ? undefined : String(state.paging.page),
  };
}

// --- writes -----------------------------------------------------------------

/** Missing or whitespace-only input counts as "no value". */
const blank = (v: unknown) => (v === undefined || (typeof v === "string" && v.trim() === "") ? null : v);
const optionalText = (max: number) => z.preprocess(blank, z.string().trim().max(max, `Keep it under ${max} characters`).nullable());

/** A date from <input type="date"> (YYYY-MM-DD) or a full ISO timestamp, stored as ISO. */
export const dateInput = z.preprocess(
  blank,
  z
    .string()
    .trim()
    .refine((s) => /^\d{4}-\d{2}-\d{2}$/.test(s) || !Number.isNaN(Date.parse(s)), "Enter a valid date")
    .transform((s) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00.000Z` : new Date(s).toISOString()))
    .nullable(),
);

export const createApplicationSchema = z.object({
  jobId: z.uuid(),
  statusId: z.uuid(),
  appliedAt: dateInput,
});
export type CreateApplicationInput = z.infer<typeof createApplicationSchema>;

export const applicationDetailsSchema = z.object({
  applicationId: z.uuid(),
  appliedAt: dateInput,
  resumeVersion: optionalText(200),
  salaryExpectation: optionalText(200),
  coverLetter: optionalText(50_000),
  notes: optionalText(20_000),
});
export type ApplicationDetailsInput = z.infer<typeof applicationDetailsSchema>;

export const APPLICATION_DATE_KINDS = ["interview", "application_follow_up"] as const;
export type ApplicationDateKind = (typeof APPLICATION_DATE_KINDS)[number];
export const APPLICATION_DATE_LABELS: Record<ApplicationDateKind, string> = {
  interview: "Interview",
  application_follow_up: "Follow-up",
};

export const applicationDateSchema = z.object({
  applicationId: z.uuid(),
  kind: z.enum(APPLICATION_DATE_KINDS),
  title: z.string().trim().min(1, "Give it a name").max(200),
  dueAt: z.iso.datetime({ offset: true }),
  note: optionalText(4000),
});
export type ApplicationDateInput = z.infer<typeof applicationDateSchema>;

// --- statuses ---------------------------------------------------------------

export const statusLabelSchema = z
  .string()
  .trim()
  .min(1, "Name the status")
  .max(40, "Keep it under 40 characters")
  .refine((s) => !/[\n\r\t]/.test(s), "One line only");

export const newStatusSchema = z.object({ label: statusLabelSchema, isClosed: z.boolean() });

export type StatusLike = { id: string; label: string; position: number; system_key: string | null; is_closed: boolean };

/** Case- and space-insensitive, matching the database's unique index. */
export function labelTaken(statuses: Pick<StatusLike, "id" | "label">[], label: string, exceptId?: string): boolean {
  const key = label.trim().toLowerCase();
  return statuses.some((s) => s.id !== exceptId && s.label.trim().toLowerCase() === key);
}

export function sortStatuses<T extends Pick<StatusLike, "position" | "label">>(statuses: T[]): T[] {
  return [...statuses].sort((a, b) => a.position - b.position || a.label.localeCompare(b.label));
}

/**
 * Move one status up or down and return the new positions (10, 20, 30...)
 * for every status whose position changed.
 */
export function reorderStatuses(statuses: StatusLike[], id: string, direction: "up" | "down"): { id: string; position: number }[] {
  const ordered = sortStatuses(statuses);
  const i = ordered.findIndex((s) => s.id === id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ordered.length) return [];
  [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
  return ordered
    .map((s, index) => ({ id: s.id, position: (index + 1) * 10, before: s.position }))
    .filter((s) => s.position !== s.before)
    .map(({ id: sid, position }) => ({ id: sid, position }));
}

/**
 * Slot a new status in: an open one goes after the last open status, a closed
 * one at the end. Returns its position and the renumbered positions (10, 20,
 * 30...) of existing statuses that have to move, so positions never collide.
 */
export function placeNewStatus(
  statuses: StatusLike[],
  isClosed: boolean,
): { position: number; updates: { id: string; position: number }[] } {
  const ordered = sortStatuses(statuses);
  let at = ordered.length;
  if (!isClosed) {
    const lastOpen = ordered.map((s) => s.is_closed).lastIndexOf(false);
    at = lastOpen + 1;
  }
  const slots: (StatusLike | null)[] = [...ordered.slice(0, at), null, ...ordered.slice(at)];
  const updates: { id: string; position: number }[] = [];
  let position = 0;
  slots.forEach((s, index) => {
    const p = (index + 1) * 10;
    if (s === null) position = p;
    else if (s.position !== p) updates.push({ id: s.id, position: p });
  });
  return { position, updates };
}

/** Today's calendar day in a time zone, stored like a date input (midnight UTC). */
export function todayAsDay(timeZone: string | null | undefined, now = new Date()): string {
  let day: string;
  try {
    day = new Intl.DateTimeFormat("en-CA", { timeZone: timeZone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    day = now.toISOString().slice(0, 10); // unknown time zone name
  }
  return `${day}T00:00:00.000Z`;
}

/** Applied dates are calendar days: compare them by day, not by instant. */
export function sameDay(a: string | null, b: string | null): boolean {
  if (!a || !b) return a === b;
  return new Date(a).toISOString().slice(0, 10) === new Date(b).toISOString().slice(0, 10);
}

/**
 * Moving to "Applied" with no applied date records today (in the user's time
 * zone): it is the moment the user says they applied. Any other move leaves
 * the date alone.
 */
export function appliedAtOnStatusChange(
  target: Pick<StatusLike, "system_key">,
  currentAppliedAt: string | null,
  timeZone: string | null | undefined,
  now = new Date(),
): string | null {
  if (currentAppliedAt) return null;
  return target.system_key === "applied" ? todayAsDay(timeZone, now) : null;
}
