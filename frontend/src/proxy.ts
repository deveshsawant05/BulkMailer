import { NextResponse, type NextRequest } from "next/server";
import { getAuthOrigin } from "@/lib/auth/config";
import { getVisualOrigin } from "@/lib/templates/visual-origin";
import { updateSession } from "@/lib/supabase/session";

export function proxy(request: NextRequest) {
  const parent = getAuthOrigin();
  const isolate = parent && getVisualOrigin(parent);
  const requestHost = request.headers.get("host");
  const visualFile = ["/visual-email-editor.html", "/visual-email-editor.js"].includes(
    request.nextUrl.pathname,
  );
  if (isolate && requestHost === new URL(isolate).host) {
    if (!visualFile || request.method !== "GET") return new NextResponse(null, { status: 404 });
    return NextResponse.next({
      headers: {
        "Content-Security-Policy": "frame-ancestors " + parent,
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  if (visualFile) return new NextResponse(null, { status: 404 });
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * Feel free to modify this pattern to include more paths.
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
