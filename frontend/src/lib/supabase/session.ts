import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function updateSession(request: NextRequest) {
  const sessionHeaders = new Headers();
  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value, options }) => request.cookies.set(name, value));
          for (const [name, value] of Object.entries(headers)) {
            sessionHeaders.set(name, value);
          }
          supabaseResponse = NextResponse.next({
            request,
            headers: sessionHeaders,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;
  const isAuthRoute = pathname.startsWith("/login") || pathname.startsWith("/auth");
  const isPublicRoute = ["/", "/privacy-policy", "/terms-of-service"].includes(pathname);
  const redirect = (pathname: string) => {
    const url = request.nextUrl.clone();
    url.pathname = pathname;
    const response = NextResponse.redirect(url);
    for (const cookie of supabaseResponse.cookies.getAll()) response.cookies.set(cookie);
    sessionHeaders.forEach((value, name) => response.headers.set(name, value));
    return response;
  };

  if (!user && !isPublicRoute && !isAuthRoute) {
    return redirect("/auth/login");
  }

  // If user is already logged in and tries to access auth routes, redirect to dashboard
  if (user && isAuthRoute) {
    return redirect("/dashboard");
  }

  return supabaseResponse;
}
