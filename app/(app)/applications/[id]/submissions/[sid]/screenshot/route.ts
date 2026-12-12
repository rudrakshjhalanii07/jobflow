import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";

// Opens a submission snapshot's screenshot through a signed link that lasts
// one minute. The bucket is private and its policies only let you read your
// own folder, so this works only for the signed-in owner.
export async function GET(request: NextRequest, ctx: RouteContext<"/applications/[id]/submissions/[sid]/screenshot">) {
  const { id, sid } = await ctx.params;
  const { supabase, user } = await getSession();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));
  const { data } = await supabase
    .from("application_submissions")
    .select("screenshot_path")
    .eq("user_id", user.id)
    .eq("application_id", id)
    .eq("id", sid)
    .maybeSingle();
  if (!data?.screenshot_path) return new NextResponse("Not found", { status: 404 });
  const { data: signed, error } = await supabase.storage.from("submissions").createSignedUrl(data.screenshot_path, 60);
  if (error || !signed) return new NextResponse("Could not open the screenshot", { status: 502 });
  return NextResponse.redirect(signed.signedUrl, { headers: { "Cache-Control": "private, no-store" } });
}
