import { redirect } from "next/navigation";
import { getIdentity } from "@/lib/supabase/identity";
import { createClient } from "@/lib/supabase/server";
import { AuthForm } from "../components/auth-form";

export default async function LogoutAllPage() {
  const identity = await getIdentity(await createClient());
  if (identity.status !== "verified") redirect("/auth/login");
  return <AuthForm screen="logout-all" />;
}
