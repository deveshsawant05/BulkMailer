import { getCaptchaSiteKey } from "@/lib/auth/config";
import { authDestination } from "@/lib/auth/routes";
import { AuthForm } from "../components/auth-form";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: PageProps<"/auth/login">) {
  const { next, notice } = await searchParams;
  return (
    <AuthForm
      screen="login"
      next={authDestination(next)}
      captchaSiteKey={getCaptchaSiteKey() ?? undefined}
      notice={
        notice === "password-reset"
          ? "Password updated. Sign in with your new password."
          : undefined
      }
    />
  );
}
