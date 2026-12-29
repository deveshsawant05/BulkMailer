import { cookies } from "next/headers";
import { getCaptchaSiteKey } from "@/lib/auth/config";
import { PENDING_SIGNUP_COOKIE } from "@/lib/auth/input";
import { AuthForm } from "../components/auth-form";
import { redirectToConfiguredAuthOrigin } from "../entry-origin";

export const dynamic = "force-dynamic";

export default async function VerifyPage() {
  await redirectToConfiguredAuthOrigin("/auth/verify");
  const pending = (await cookies()).has(PENDING_SIGNUP_COOKIE);
  return (
    <AuthForm
      screen={pending ? "verify" : "resend"}
      captchaSiteKey={pending ? undefined : (getCaptchaSiteKey() ?? undefined)}
    />
  );
}
