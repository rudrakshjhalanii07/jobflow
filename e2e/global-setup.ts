import { signedInClient, userA, userB, type TestUser } from "./env";

const DEFAULT_LABELS: Record<string, [string, number]> = {
  interested: ["Interested", 10],
  preparing: ["Preparing", 20],
  ready_for_review: ["Ready for review", 30],
  applied: ["Applied", 40],
  assessment: ["Assessment", 50],
  outreach_sent: ["Outreach sent", 60],
  interview: ["Interview", 70],
  offer: ["Offer", 80],
  rejected: ["Rejected", 90],
  withdrawn: ["Withdrawn", 100],
  archived: ["Archived", 110],
};

/**
 * Reset a test user's own data, signed in as that user (RLS applies, so this
 * cannot reach any other account). Deleting jobs cascades to applications,
 * reminders, matches and their activity rows.
 */
async function reset(user: TestUser) {
  const { client, userId } = await signedInClient(user);
  const check = (what: string, r: { error: { message: string } | null }) => {
    if (r.error) throw new Error(`Reset ${user.email}: ${what}: ${r.error.message}`);
  };
  check("jobs", await client.from("jobs").delete().eq("user_id", userId));
  check("contacts", await client.from("contacts").delete().eq("user_id", userId));
  check("companies", await client.from("companies").delete().eq("user_id", userId));
  check(
    "eligibility settings",
    await client
      .from("profiles")
      .update({ residence_country: null, work_authorized_countries: [], needs_sponsorship_elsewhere: null, relocation: null, follow_up_settings: {} })
      .eq("id", userId),
  );
  check("custom statuses", await client.from("application_statuses").delete().eq("user_id", userId).is("system_key", null));
  for (const [key, [label, position]] of Object.entries(DEFAULT_LABELS)) {
    check(`status ${key}`, await client.from("application_statuses").update({ label, position }).eq("user_id", userId).eq("system_key", key));
  }
  await client.auth.signOut();
}

export default async function globalSetup() {
  await reset(userA());
  await reset(userB());
}
