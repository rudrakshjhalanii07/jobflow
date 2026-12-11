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

// --- start stage --------------------------------------------------------------

/**
 * Where a new application starts when you don't pick: Interested, or the
 * first open stage if Interested was removed or renamed away.
 */
export function startStatus<T extends StatusLike>(statuses: T[]): T | undefined {
  const ordered = sortStatuses(statuses);
  return ordered.find((s) => s.system_key === "interested") ?? ordered.find((s) => !s.is_closed) ?? ordered[0];
}

// --- follow-ups ---------------------------------------------------------------

export const FOLLOW_UP_DEFAULT_DAYS = 7;
export const FOLLOW_UP_MAX_DAYS = 60;
/** Reminders land at this local hour, so they show up at the start of a working day. */
export const FOLLOW_UP_HOUR = 9;

export const followUpSettingsSchema = z.object({
  /** Days after applying to follow up. 0 turns automatic follow-ups off. */
  afterApplyDays: z.coerce.number().int("Whole days only").min(0).max(FOLLOW_UP_MAX_DAYS, `At most ${FOLLOW_UP_MAX_DAYS} days`),
});
export type FollowUpSettings = z.infer<typeof followUpSettingsSchema>;

/** Reads profiles.follow_up_settings; anything missing or invalid falls back to the default. */
export function parseFollowUpSettings(raw: unknown): FollowUpSettings {
  const days = (raw as { afterApplyDays?: unknown } | null)?.afterApplyDays;
  const parsed = followUpSettingsSchema.safeParse({ afterApplyDays: days ?? FOLLOW_UP_DEFAULT_DAYS });
  return parsed.success ? parsed.data : { afterApplyDays: FOLLOW_UP_DEFAULT_DAYS };
}

/** The UTC instant of a wall-clock time on a calendar day in a time zone. */
export function zonedTimeToUtc(day: string, hour: number, timeZone: string | null | undefined): Date {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, hour);
  let offset = 0;
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: timeZone ?? "UTC",
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
        .formatToParts(new Date(guess))
        .map((p) => [p.type, p.value]),
    );
    const asLocal = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    offset = asLocal - guess;
  } catch {
    offset = 0; // unknown time zone name: treat as UTC
  }
  return new Date(guess - offset);
}

/** Adds whole calendar days to a YYYY-MM-DD (or ISO) day. */
export function addDays(day: string, days: number): string {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * When to follow up on an application: N days after the day you applied, at
 * 9:00 in your time zone. Null when automatic follow-ups are off.
 */
export function followUpDueAt(appliedDay: string, settings: FollowUpSettings, timeZone: string | null | undefined): string | null {
  if (settings.afterApplyDays <= 0) return null;
  return zonedTimeToUtc(addDays(appliedDay, settings.afterApplyDays), FOLLOW_UP_HOUR, timeZone).toISOString();
}

export type FollowUpPlan =
  | { kind: "schedule"; dueAt: string }
  | { kind: "dismiss" }
  | { kind: "none" };

/**
 * What a move to a status means for follow-ups:
 *  - into Applied, with no pending follow-up: schedule one;
 *  - into a closed status (Rejected, Withdrawn, Archived...): dismiss the
 *    pending ones, there is nobody left to chase;
 *  - anything else: leave them alone.
 */
export function followUpPlanForMove(input: {
  target: Pick<StatusLike, "system_key" | "is_closed">;
  appliedDay: string | null;
  hasPendingFollowUp: boolean;
  settings: FollowUpSettings;
  timeZone: string | null | undefined;
}): FollowUpPlan {
  const { target, appliedDay, hasPendingFollowUp, settings, timeZone } = input;
  if (target.is_closed) return hasPendingFollowUp ? { kind: "dismiss" } : { kind: "none" };
  if (target.system_key !== "applied" || hasPendingFollowUp || !appliedDay) return { kind: "none" };
  const dueAt = followUpDueAt(appliedDay, settings, timeZone);
  return dueAt ? { kind: "schedule", dueAt } : { kind: "none" };
}

export type FollowUpBucket = "overdue" | "today" | "upcoming";

/** Sorts a due date into overdue / today / upcoming, by calendar day in the user's time zone. */
export function followUpBucket(dueAt: string, now: Date, timeZone: string | null | undefined): FollowUpBucket {
  const today = todayAsDay(timeZone, now).slice(0, 10);
  const dueDay = todayAsDay(timeZone, new Date(dueAt)).slice(0, 10);
  return dueDay < today ? "overdue" : dueDay === today ? "today" : "upcoming";
}

// --- who's involved -----------------------------------------------------------

export const APPLICATION_CHANNELS = ["direct", "agency", "referral", "platform", "other"] as const;
export type ApplicationChannel = (typeof APPLICATION_CHANNELS)[number];
export const APPLICATION_CHANNEL_LABELS: Record<ApplicationChannel, string> = {
  direct: "Directly with the employer",
  agency: "Through a recruiting agency",
  referral: "Referral",
  platform: "Job platform (e.g. LinkedIn Easy Apply)",
  other: "Other",
};

export const EMPLOYER_MODES = ["posting", "named", "undisclosed"] as const;
export type EmployerMode = (typeof EMPLOYER_MODES)[number];

export const applicationPeopleSchema = z
  .object({
    applicationId: z.uuid(),
    channel: z.preprocess(blank, z.enum(APPLICATION_CHANNELS).nullable()),
    employerMode: z.enum(EMPLOYER_MODES),
    employerName: optionalText(200),
    agencyName: optionalText(200),
    recruiterName: optionalText(200),
    recruiterEmail: z.preprocess(blank, z.email("Enter a valid email").max(320).nullable()),
    recruiterLinkedin: z.preprocess(
      blank,
      z
        .url("Enter a full link, starting with https://")
        .max(500)
        .refine((u) => /^https?:\/\//i.test(u), "Enter a full link, starting with https://")
        .nullable(),
    ),
  })
  .superRefine((v, ctx) => {
    if (v.employerMode === "named" && !v.employerName) ctx.addIssue({ code: "custom", path: ["employerName"], message: "Name the employer" });
    if (!v.recruiterName && (v.recruiterEmail || v.recruiterLinkedin))
      ctx.addIssue({ code: "custom", path: ["recruiterName"], message: "Name the recruiter" });
  });
export type ApplicationPeopleInput = z.infer<typeof applicationPeopleSchema>;
