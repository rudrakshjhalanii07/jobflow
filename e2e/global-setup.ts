import { signedInClient, userA, userB, type TestUser } from "./env";

const DEFAULT_LABELS: Record<string, [string, number]> = {
  preparing: ["Preparing", 10],
  applied: ["Applied", 20],
  outreach_sent: ["Outreach sent", 30],
  interview: ["Interview", 40],
  offer: ["Offer", 50],
  rejected: ["Rejected", 60],
  withdrawn: ["Withdrawn", 70],
  archived: ["Archived", 80],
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
  check("companies", await client.from("companies").delete().eq("user_id", userId));
  check(
    "eligibility settings",
    await client
      .from("profiles")
      .update({ residence_country: null, work_authorized_countries: [], needs_sponsorship_elsewhere: null, relocation: null })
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
