import type { AtsRef } from "./ats";

/**
 * A company worth looking into, found in a public source (an HN hiring post,
 * a YC job post). The resolver turns it into ATS boards.
 */
export type CompanyLead = {
  name: string;
  /** The company's own site, when the source gives one (never an ATS or aggregator). */
  website?: string;
  /** ATS boards linked directly from the source. */
  ats: AtsRef[];
  /** ATS short links in the source (grnh.se); the resolver follows them. */
  shortLinks?: string[];
  /** Where the lead came from: the HN post or job story, or the LinkedIn job an alert listed. */
  evidenceUrl: string;
  source: "hn" | "linkedin_alert";
  /** True when the source is the company's own hiring post (it vouches for the links in it). */
  postedByCompany: boolean;
  /** Free public contact signals from the post (author handle, emails written in it). Stored, never contacted. */
  contacts: { author?: string; emails: string[] };
};
