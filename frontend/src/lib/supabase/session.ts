import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getAuthOrigin } from "@/lib/auth/config";
import { AUTH_CACHE_CONTROL } from "@/lib/auth/responses";
import { authDestination } from "@/lib/auth/routes";
import { getPublicSupabaseConfig } from "@/lib/config/public";
import { getIdentity } from "./identity";

const PUBLIC = new Set(["/", "/privacy-policy", "/terms-of-service"]);
const SIGN_IN_PAGES = new Set(["/auth/login", "/auth/signup"]);

export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (PUBLIC.has(pathname)) return NextResponse.next();

  const authRoute = pathname === "/auth" || pathname.startsWith("/auth/");
  const authPage = request.method === "GET" && SIGN_IN_PAGES.has(pathname);
  const sessionHeaders = new Headers();
  sessionHeaders.set("Cache-Control", AUTH_CACHE_CONTROL);
  if (pathname === "/api/auth/gmail/callback") sessionHeaders.set("Referrer-Policy", "no-referrer");
  if (authRoute) {
    const callback =
      pathname === "/auth/callback" ||
      pathname === "/auth/recovery/link" ||
      pathname === "/auth/verify/link";
    // Clean form pages need a same-origin Origin header on native POSTs.
    sessionHeaders.set("Referrer-Policy", callback ? "no-referrer" : "same-origin");
  }

  if (authRoute && !authPage) return NextResponse.next({ headers: sessionHeaders });

  let supabaseResponse = NextResponse.next({
    request,
    headers: sessionHeaders,
  });

  const { url, key } = getPublicSupabaseConfig();
  const supabase = createServerClient(url, key, {
    cookieOptions: {
      secure: getAuthOrigin()?.startsWith("https:") ?? process.env.NODE_ENV === "production",
    },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        for (const [name, value] of Object.entries(headers ?? {})) {
          sessionHeaders.set(name, value);
        }
        sessionHeaders.set("Cache-Control", AUTH_CACHE_CONTROL);
        supabaseResponse = NextResponse.next({
          request,
          headers: sessionHeaders,
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options),
        );
      },
    },
  });

  const identity = await getIdentity(supabase);
  const unavailable = () =>
    new NextResponse("Authentication is temporarily unavailable. Try again shortly.", {
      status: 503,
      headers: sessionHeaders,
    });
  const redirect = (path: string) => {
    const origin = getAuthOrigin();
    if (!origin) return unavailable();
    const response = new NextResponse(null, {
      status: 307,
      headers: { Location: new URL(path, origin).href },
    });
    for (const cookie of supabaseResponse.cookies.getAll()) response.cookies.set(cookie);
    sessionHeaders.forEach((value, name) => response.headers.set(name, value));
    return response;
  };

  if (authPage && identity.status === "verified")
    return redirect(authDestination(request.nextUrl.searchParams.get("next")));
  if (authPage || identity.status === "verified") return supabaseResponse;
  if (identity.status === "unavailable") return unavailable();
  if (identity.status === "forbidden") return redirect("/auth/error?issue=verification");

  const next = authDestination(pathname);
  return redirect(
    next === "/dashboard" ? "/auth/login" : `/auth/login?next=${encodeURIComponent(next)}`,
  );
}
