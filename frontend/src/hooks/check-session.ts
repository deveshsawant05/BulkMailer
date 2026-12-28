"use client";

import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { hasVerifiedEmail } from "@/lib/auth/provider-user";
import { createClient } from "@/lib/supabase/client";

export default function useCheckSession() {
  const [supabase] = useState(createClient);
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<(User & { email: string }) | null>(null);
  const router = useRouter();

  useEffect(() => {
    let active = true;
    void supabase.auth
      .getUser()
      .then(({ data, error }) => {
        if (!active) return;
        if (!error && hasVerifiedEmail(data.user)) setUser(data.user);
        else router.replace("/auth/login");
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        router.replace("/auth/login");
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [supabase, router]);

  return { loading, user };
}
