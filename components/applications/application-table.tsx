import Link from "next/link";
import { ArrowDown } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ApplicationSort } from "@/lib/applications/schema";
import type { ApplicationListItem } from "@/lib/applications/queries";
import { absoluteDate, formatDay, relativeDate } from "@/lib/format";
import { firstOf } from "@/lib/jobs/queries";
import { listHref } from "@/lib/list-params";
import { cn } from "@/lib/utils";
import { StatusSelect, type StatusOption } from "./status-select";

type Params = Record<string, string | undefined>;

const ASCENDING: ApplicationSort[] = ["company", "status", "follow_up", "interview"];

function SortHeader({ label, sort, current, basePath, params }: { label: string; sort: ApplicationSort; current: ApplicationSort; basePath: string; params: Params }) {
  const active = sort === current;
  const asc = ASCENDING.includes(sort);
  return (
    <TableHead aria-sort={active ? (asc ? "ascending" : "descending") : undefined}>
      <Link href={listHref(basePath, params, { sort: sort === "updated" ? undefined : sort })} className={cn("inline-flex items-center gap-1 hover:text-foreground", active && "text-foreground")}>
        {label}
        {active && <ArrowDown className={cn("size-3", asc && "rotate-180")} aria-hidden />}
      </Link>
    </TableHead>
  );
}

/** The same page of applications as the board, as rows. */
export function ApplicationTable({
  applications,
  statuses,
  sort,
  basePath,
  params,
  timeZone,
  now,
}: {
  applications: ApplicationListItem[];
  statuses: StatusOption[];
  sort: ApplicationSort;
  basePath: string;
  params: Params;
  timeZone: string | null;
  now: number;
}) {
  const h = { current: sort, basePath, params };
  return (
    <Table className="min-w-[900px]">
      <TableHeader>
        <TableRow className="text-xs">
          <TableHead>Role</TableHead>
          <SortHeader label="Company" sort="company" {...h} />
          <SortHeader label="Status" sort="status" {...h} />
          <SortHeader label="Applied" sort="applied" {...h} />
          <SortHeader label="Next interview" sort="interview" {...h} />
          <SortHeader label="Next follow-up" sort="follow_up" {...h} />
          <TableHead>Résumé</TableHead>
          <SortHeader label="Updated" sort="updated" {...h} />
        </TableRow>
      </TableHeader>
      <TableBody>
        {applications.map((a) => {
          const job = firstOf(a.job);
          const overdue = a.next_follow_up_at && Date.parse(a.next_follow_up_at) <= now;
          return (
            <TableRow key={a.id} className="align-top">
              <TableCell className="max-w-64 whitespace-normal">
                <Link href={`/applications/${a.id}`} className="font-medium hover:underline hover:underline-offset-4">
                  {job?.title ?? "Untitled"}
                </Link>
              </TableCell>
              <TableCell className="max-w-48 whitespace-normal">{job?.company_name}</TableCell>
              <TableCell>
                <StatusSelect applicationId={a.id} statusId={a.status_id} statuses={statuses} label={`Status of ${job?.title ?? "application"}`} />
              </TableCell>
              <TableCell className="tabular">{formatDay(a.applied_at) ?? <span className="text-muted-foreground">—</span>}</TableCell>
              <TableCell className="tabular">{absoluteDate(a.next_interview_at, timeZone) ?? <span className="text-muted-foreground">—</span>}</TableCell>
              <TableCell className={cn("tabular", overdue && "font-medium text-amber-ink")}>
                {absoluteDate(a.next_follow_up_at, timeZone) ?? <span className="text-muted-foreground">—</span>}
                {overdue && <span className="block text-xs">Due</span>}
              </TableCell>
              <TableCell className="max-w-40 truncate text-muted-foreground">{a.resume_version ?? "—"}</TableCell>
              <TableCell className="text-muted-foreground">{relativeDate(a.updated_at, now)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
