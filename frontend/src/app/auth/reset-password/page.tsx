import { redirect } from "next/navigation";
import { getRecoveryProof } from "@/lib/auth/recovery";
import { createClient } from "@/lib/supabase/server";
import { AuthForm } from "../components/auth-form";

export default async function ResetPasswordPage() {
  const proof = await getRecoveryProof(await createClient()).catch(() => undefined);
  if (!proof) redirect("/auth/error?issue=recovery");
  return <AuthForm screen={proof.stage === "finish" ? "cleanup" : "reset"} />;
}
