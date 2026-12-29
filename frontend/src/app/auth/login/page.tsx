import { getCaptchaSiteKey } from "@/lib/auth/config";
import { authDestination } from "@/lib/auth/routes";
import { AuthForm } from "../components/auth-form";
import { redirectToConfiguredAuthOrigin } from "../entry-origin";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: PageProps<"/auth/login">) {
  const { next, notice } = await searchParams;
  await redirectToConfiguredAuthOrigin("/auth/login", next);
  return (
    <AuthForm
      screen="login"
      next={authDestination(next)}
      captchaSiteKey={getCaptchaSiteKey() ?? undefined}
      notice={
        notice === "password-reset"
          ? "Password updated. Sign in with your new password."
          : notice === "email-verified"
            ? "Email verified. Sign in to your account."
            : undefined
      }
    />
  );
}
