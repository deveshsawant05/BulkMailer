import { getCaptchaSiteKey } from "@/lib/auth/config";
import { authDestination } from "@/lib/auth/routes";
import { AuthForm } from "../components/auth-form";

export const dynamic = "force-dynamic";

export default async function SignupPage({ searchParams }: PageProps<"/auth/signup">) {
  const { next } = await searchParams;
  return (
    <AuthForm
      screen="signup"
      next={authDestination(next)}
      captchaSiteKey={getCaptchaSiteKey() ?? undefined}
    />
  );
}
