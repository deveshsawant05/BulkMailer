import { getCaptchaSiteKey } from "@/lib/auth/config";
import { AuthForm } from "../components/auth-form";

export const dynamic = "force-dynamic";

export default function ForgotPasswordPage() {
  return <AuthForm screen="forgot" captchaSiteKey={getCaptchaSiteKey() ?? undefined} />;
}
