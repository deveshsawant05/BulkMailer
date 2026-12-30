import { senderOperation, senderRedirect } from "@/lib/gmail/sender-bff";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const state = query.get("state");
  const code = query.get("code");
  const cancelled = query.has("error");
  if (
    !state ||
    !/^[A-Za-z0-9_-]{43}$/.test(state) ||
    ["state", "code", "error"].some((key) => query.getAll(key).length > 1) ||
    (cancelled ? code !== null : !code || !/^[!-~]{1,2048}$/.test(code))
  )
    return senderRedirect("invalid_state");
  try {
    const result = await senderOperation(
      "gmail/oauth/callback",
      cancelled ? { state, cancelled } : { state, cancelled, code },
    );
    return senderRedirect(result.status);
  } catch {
    return senderRedirect("unavailable");
  }
}
