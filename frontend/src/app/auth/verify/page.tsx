import { getCaptchaSiteKey } from "@/lib/auth/config";
import { authDestination } from "@/lib/auth/routes";
import { AuthForm } from "../components/auth-form";

export const dynamic = "force-dynamic";

export default async function VerifyPage({ searchParams }: PageProps<"/auth/verify">) {
  const { next } = await searchParams;
  return (
    <AuthForm
      screen="verify"
      next={authDestination(next)}
      captchaSiteKey={getCaptchaSiteKey() ?? undefined}
    />
  );
}
