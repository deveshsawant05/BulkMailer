export const AUTH_CACHE_CONTROL = "private, no-store, max-age=0";

export function authRedirect(path: string, origin?: string) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: origin ? new URL(path, origin).href : path,
      "Cache-Control": AUTH_CACHE_CONTROL,
      "Referrer-Policy": "no-referrer",
    },
  });
}
