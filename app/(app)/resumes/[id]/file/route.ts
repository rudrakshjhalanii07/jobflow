import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";

// Opens a résumé's PDF through a signed link that lasts one minute. The
// bucket is private and its policies only let you read your own folder, so
// this works only for the signed-in owner.
export async function GET(request: NextRequest, ctx: RouteContext<"/resumes/[id]/file">) {
  const { id } = await ctx.params;
  const { supabase, user } = await getSession();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));
  const { data } = await supabase.from("resumes").select("file_path, file_name").eq("user_id", user.id).eq("id", id).maybeSingle();
  if (!data?.file_path) return new NextResponse("Not found", { status: 404 });
  const { data: signed, error } = await supabase.storage.from("resumes").createSignedUrl(data.file_path, 60, { download: data.file_name ?? true });
  if (error || !signed) return new NextResponse("Could not open the file", { status: 502 });
  return NextResponse.redirect(signed.signedUrl, { headers: { "Cache-Control": "private, no-store" } });
}
