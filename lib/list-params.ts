// Shared URL-state helpers for paginated, filterable lists. Pure: no server
// imports, so they are unit-tested and usable from client components.

export type SearchParams = Record<string, string | string[] | undefined>;

export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;

/** First value of a param ("" counts as absent). */
export function one(params: SearchParams, key: string): string | undefined {
  const v = params[key];
  const s = Array.isArray(v) ? v[0] : v;
  return s === undefined || s === "" ? undefined : s;
}

/** Every non-empty value of a repeatable param, de-duplicated, in order. */
export function many(params: SearchParams, key: string): string[] {
  const v = params[key];
  const list = Array.isArray(v) ? v : v === undefined ? [] : [v];
  return [...new Set(list.flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean))];
}

export type Paging = { page: number; perPage: number };

export function parsePaging(params: SearchParams): Paging {
  const page = Number.parseInt(one(params, "page") ?? "1", 10);
  const per = Number.parseInt(one(params, "per") ?? String(DEFAULT_PAGE_SIZE), 10);
  return {
    page: Number.isFinite(page) && page >= 1 ? Math.min(page, 10_000) : 1,
    perPage: (PAGE_SIZES as readonly number[]).includes(per) ? per : DEFAULT_PAGE_SIZE,
  };
}

/** Inclusive row range for PostgREST's .range(from, to). */
export function pageRange({ page, perPage }: Paging): [number, number] {
  const from = (page - 1) * perPage;
  return [from, from + perPage - 1];
}

export type PageInfo = Paging & { total: number; pageCount: number; from: number; to: number; outOfRange: boolean };

export function pageInfo(paging: Paging, total: number, rowsOnPage: number): PageInfo {
  const pageCount = Math.max(1, Math.ceil(total / paging.perPage));
  const from = rowsOnPage === 0 ? 0 : (paging.page - 1) * paging.perPage + 1;
  return {
    ...paging,
    total,
    pageCount,
    from,
    to: rowsOnPage === 0 ? 0 : from + rowsOnPage - 1,
    outOfRange: total > 0 && paging.page > pageCount,
  };
}

/**
 * Build a URL for the same list with some params changed. `undefined`, null
 * or "" removes a param. Changing anything but the page resets to page 1, so
 * a new filter never lands on an empty page.
 */
export function listHref(
  basePath: string,
  current: Record<string, string | string[] | number | undefined | null>,
  changes: Record<string, string | string[] | number | undefined | null> = {},
): string {
  const merged = { ...current, ...changes };
  if (!("page" in changes)) delete merged.page;
  const qs = new URLSearchParams();
  for (const key of Object.keys(merged).sort()) {
    const v = merged[key];
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) for (const item of v) qs.append(key, item);
    else qs.set(key, String(v));
  }
  if (qs.get("page") === "1") qs.delete("page");
  const s = qs.toString();
  return s ? `${basePath}?${s}` : basePath;
}

/** PostgREST filter syntax treats these as operators; strip them from free text. */
export function searchTerm(q: string) {
  return q.replace(/[%_,.()*\\:"']/g, " ").trim().replace(/\s+/g, " ");
}
