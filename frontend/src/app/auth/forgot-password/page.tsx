import { getCaptchaSiteKey } from "@/lib/auth/config";
import { AuthForm } from "../components/auth-form";
import { redirectToConfiguredAuthOrigin } from "../entry-origin";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage() {
  await redirectToConfiguredAuthOrigin("/auth/forgot-password");
  return <AuthForm screen="forgot" captchaSiteKey={getCaptchaSiteKey() ?? undefined} />;
}
