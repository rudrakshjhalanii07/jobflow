// Polite fetching of public company pages: robots.txt is respected, pages are
// capped in size and time, and only a handful are read per company.

const USER_AGENT = "JobFlow (self-hosted job search CRM; reads public careers pages)";
const MAX_BYTES = 1_500_000;

export type WebContext = {
  fetch: typeof fetch;
  timeoutMs: number;
  /** robots.txt rules per origin, shared across a run. */
  robots: Map<string, RobotsRules>;
  /** Requests made (for budgets and reports). */
  requests: number;
};

export function newWebContext(f: typeof fetch = fetch, timeoutMs = 8_000): WebContext {
  return { fetch: f, timeoutMs, robots: new Map(), requests: 0 };
}

export type RobotsRules = { allow: string[]; disallow: string[] };

/**
 * The rules that apply to us in a robots.txt: the group for "jobflow" if
 * there is one, otherwise the "*" group. Pure.
 */
export function parseRobots(text: string): RobotsRules {
  type Group = { agents: string[]; allow: string[]; disallow: string[] };
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === "disallow" && value) current.disallow.push(value);
    if (key === "allow" && value) current.allow.push(value);
  }
  const mine = groups.find((g) => g.agents.some((a) => a.startsWith("jobflow"))) ?? groups.find((g) => g.agents.includes("*"));
  return { allow: mine?.allow ?? [], disallow: mine?.disallow ?? [] };
}

function ruleMatches(rule: string, path: string): boolean {
  // Supports "*" wildcards and a trailing "$" anchor.
  const anchored = rule.endsWith("$");
  const body = (anchored ? rule.slice(0, -1) : rule).split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`).test(path);
}

/** Longest matching rule wins; Allow wins a tie. Pure. */
export function robotsAllows(rules: RobotsRules, path: string): boolean {
  let best: { len: number; allow: boolean } | null = null;
  for (const [list, allow] of [[rules.disallow, false], [rules.allow, true]] as const) {
    for (const rule of list) {
      if (!ruleMatches(rule, path)) continue;
      if (!best || rule.length > best.len || (rule.length === best.len && allow)) best = { len: rule.length, allow };
    }
  }
  return best ? best.allow : true;
}

async function rawGet(url: string, ctx: WebContext, accept: string): Promise<{ status: number; url: string; text: string; type: string } | null> {
  ctx.requests++;
  try {
    const res = await ctx.fetch(url, {
      headers: { "user-agent": USER_AGENT, accept },
      redirect: "follow",
      signal: AbortSignal.timeout(ctx.timeoutMs),
      cache: "no-store",
    });
    const type = res.headers.get("content-type") ?? "";
    const reader = res.body?.getReader();
    if (!reader) return { status: res.status, url: res.url || url, text: "", type };
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      chunks.push(value);
      if (size > MAX_BYTES) {
        await reader.cancel();
        break;
      }
    }
    const text = new TextDecoder().decode(Buffer.concat(chunks));
    return { status: res.status, url: res.url || url, text, type };
  } catch {
    return null;
  }
}

/**
 * The rules a robots.txt response gives us (RFC 9309). A missing robots.txt
 * (4xx, or an HTML error page) allows everything; one we can't read (5xx,
 * network) is "disallow all", the cautious reading. Pure.
 */
export function rulesFromResponse(res: { status: number; type: string; text: string } | null): RobotsRules {
  if (!res) return { allow: [], disallow: ["/"] };
  if (res.status >= 200 && res.status < 300) return /html/i.test(res.type) ? { allow: [], disallow: [] } : parseRobots(res.text);
  if (res.status >= 400 && res.status < 500) return { allow: [], disallow: [] };
  return { allow: [], disallow: ["/"] };
}

async function rulesFor(origin: string, ctx: WebContext): Promise<RobotsRules> {
  const cached = ctx.robots.get(origin);
  if (cached) return cached;
  const rules = rulesFromResponse(await rawGet(`${origin}/robots.txt`, ctx, "text/plain"));
  ctx.robots.set(origin, rules);
  return rules;
}

// ---------------------------------------------------------------------------
// robots.txt for API hosts (ATS board APIs, HN). Every automated request
// JobFlow makes checks the host's robots.txt first, the same rules as for
// careers pages. Rules are cached per process: 12 h when read, 10 min when
// the file couldn't be read (so a blip doesn't block a host for long).
// ---------------------------------------------------------------------------

const API_USER_AGENT = "JobFlow (self-hosted job search CRM)";
const apiRobots = new Map<string, { rules: Promise<RobotsRules>; until: number }>();

async function readApiRobots(origin: string, f: typeof fetch): Promise<{ rules: RobotsRules; readable: boolean }> {
  try {
    const res = await f(`${origin}/robots.txt`, {
      headers: { "user-agent": API_USER_AGENT, accept: "text/plain" },
      signal: AbortSignal.timeout(8_000),
      cache: "no-store",
    });
    const text = res.status >= 200 && res.status < 300 ? (await res.text()).slice(0, 500_000) : "";
    return { rules: rulesFromResponse({ status: res.status, type: res.headers.get("content-type") ?? "", text }), readable: res.status < 500 };
  } catch {
    return { rules: rulesFromResponse(null), readable: false };
  }
}

/** May JobFlow request this API URL? Reads (and caches) the host's robots.txt. */
export async function apiAllowedByRobots(url: string, f: typeof fetch): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const now = Date.now();
  let entry = apiRobots.get(u.origin);
  if (!entry || entry.until < now) {
    const read = readApiRobots(u.origin, f);
    entry = { rules: read.then((r) => r.rules), until: now + 12 * 3_600_000 };
    apiRobots.set(u.origin, entry);
    void read.then((r) => {
      if (!r.readable) entry!.until = Date.now() + 10 * 60_000;
    });
  }
  return robotsAllows(await entry.rules, u.pathname + u.search);
}

/** Forget cached API robots.txt rules (tests). */
export function clearApiRobotsCache() {
  apiRobots.clear();
}

/**
 * Where a short link (grnh.se) points: one GET without following the
 * redirect, robots.txt respected. Null when it isn't a redirect or can't be read.
 */
export async function fetchRedirect(url: string, ctx: WebContext): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const rules = await rulesFor(u.origin, ctx);
  if (!robotsAllows(rules, u.pathname + u.search)) return null;
  ctx.requests++;
  try {
    const res = await ctx.fetch(u.href, {
      headers: { "user-agent": USER_AGENT, accept: "text/html" },
      redirect: "manual",
      signal: AbortSignal.timeout(ctx.timeoutMs),
      cache: "no-store",
    });
    await res.body?.cancel();
    const location = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !location) return null;
    return new URL(location, u.href).href;
  } catch {
    return null;
  }
}

export type Page = { url: string; html: string };
export type PageResult = { page: Page | null; blocked?: "robots" | "error" | "not_html" | "status" };

/** GET an HTML page if robots.txt allows it. */
export async function fetchPage(url: string, ctx: WebContext): Promise<PageResult> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { page: null, blocked: "error" };
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { page: null, blocked: "error" };
  const rules = await rulesFor(u.origin, ctx);
  if (!robotsAllows(rules, u.pathname + u.search)) return { page: null, blocked: "robots" };
  const res = await rawGet(u.href, ctx, "text/html,application/xhtml+xml");
  if (!res) return { page: null, blocked: "error" };
  if (res.status < 200 || res.status >= 300) return { page: null, blocked: "status" };
  if (res.type && !/html|xml/i.test(res.type)) return { page: null, blocked: "not_html" };
  return { page: { url: res.url, html: res.text } };
}

/**
 * HTTP status of a public page, if robots.txt allows reading it. Null when it
 * couldn't be read (network error, robots.txt, a bad URL): that says nothing
 * about the page.
 */
export async function fetchStatus(url: string, ctx: WebContext): Promise<{ status: number; url: string } | null> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const rules = await rulesFor(u.origin, ctx);
  if (!robotsAllows(rules, u.pathname + u.search)) return null;
  const res = await rawGet(u.href, ctx, "text/html,application/xhtml+xml");
  return res ? { status: res.status, url: res.url } : null;
}
