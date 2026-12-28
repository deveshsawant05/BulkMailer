import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PENDING_RECOVERY_COOKIE } from "@/lib/auth/recovery";
import { AuthForm } from "../components/auth-form";

export default async function RecoveryPage() {
  if (!(await cookies()).has(PENDING_RECOVERY_COOKIE)) redirect("/auth/error?issue=recovery");
  return <AuthForm screen="confirm" />;
}
