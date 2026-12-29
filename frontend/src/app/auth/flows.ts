"use server";

import { createClient as createSupabaseClient, type AuthError } from "@supabase/supabase-js";
import { cookies, headers } from "next/headers";
import { getAuthOrigin, getCaptchaSiteKey, getRecoverySigningKey } from "@/lib/auth/config";
import { authInputs, parseForm, emailLinkToken, PENDING_SIGNUP_COOKIE } from "@/lib/auth/input";
import { hasVerifiedEmail } from "@/lib/auth/provider-user";
import {
  clearAuthLinkCookie,
  clearRecoveryProof,
  createRecoveryState,
  getRecoveryProof,
  matchesRecoveryRecipient,
  PENDING_RECOVERY_COOKIE,
  readPendingRecovery,
  setRecoveryProof,
} from "@/lib/auth/recovery";
import { authDestination } from "@/lib/auth/routes";
import { getPublicSupabaseConfig } from "@/lib/config/public";
import { createClient } from "@/lib/supabase/server";

type Field = "firstName" | "lastName" | "email" | "password";
export type AuthResult =
  | { kind: "error"; message: string; field?: Field }
  | { kind: "navigate"; to: string }
  | { kind: "sent" | "cleanup" };

const UNAVAILABLE: AuthResult = {
  kind: "error",
  message: "Authentication is temporarily unavailable. Try again shortly.",
};
const INVALID_LOGIN: AuthResult = {
  kind: "error",
  message: "Sign-in couldn’t be completed. Check your credentials or use another way to sign in.",
};
const INVALID_VERIFICATION: AuthResult = {
  kind: "error",
  message: "This verification link is invalid or expired. Request a new link.",
};
const RECOVERY_ERROR: AuthResult = {
  kind: "error",
  message: "This reset link is invalid or expired. Request a new reset link.",
};
const FIELDS = new Set<unknown>(["firstName", "lastName", "email", "password"]);

async function trustedOrigin() {
  const origin = getAuthOrigin();
  if (origin && (await headers()).get("origin") === origin) return origin;
}

function invalidInput(error: { issues: { path: PropertyKey[] }[] }): AuthResult {
  const field = error.issues[0]?.path[0];
  if (typeof field !== "string" || !FIELDS.has(field))
    return { kind: "error", message: "Check the form and try again." };
  const label = field === "firstName" ? "first name" : field === "lastName" ? "last name" : field;
  return {
    kind: "error",
    field: field as Field,
    message:
      field === "password"
        ? "Check the password requirements and try again."
        : `Enter a valid ${label}.`,
  };
}

function isUnavailable(error: AuthError) {
  return !error.status || error.status >= 500;
}

function captchaError(token: string | undefined): AuthResult | undefined {
  const key = getCaptchaSiteKey();
  if (key === null) return UNAVAILABLE;
  if (key && !token)
    return { kind: "error", message: "Complete the security check and try again." };
}

function operationError(error: AuthError): AuthResult | undefined {
  if (isUnavailable(error)) return UNAVAILABLE;
  if (error.code === "over_request_rate_limit") {
    return { kind: "error", message: "Too many requests. Wait a moment and try again." };
  }
  if (error.code === "captcha_failed") {
    return { kind: "error", message: "The security check could not be verified. Try again." };
  }
}

// Account-specific outcomes share the same response. Configuration and transport
// failures get retry feedback without exposing provider diagnostics.
function emailRequestError(error: AuthError): AuthResult {
  switch (error.code) {
    case "user_not_found":
    case "user_already_exists":
    case "email_exists":
    case "email_address_not_authorized":
    case "over_email_send_rate_limit":
      return { kind: "sent" };
    default:
      return operationError(error) ?? UNAVAILABLE;
  }
}

function createEmailLinkAuth() {
  const { url, key } = getPublicSupabaseConfig();
  const { auth } = createSupabaseClient(url, key, {
    auth: {
      flowType: "implicit",
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return auth;
}

export async function passwordSignIn(form: FormData): Promise<AuthResult> {
  const parsed = parseForm(authInputs.login, form);
  if (!parsed.success) return invalidInput(parsed.error);
  if (!(await trustedOrigin())) return UNAVAILABLE;
  const { email, password, next, captchaToken } = parsed.data;
  const captcha = captchaError(captchaToken);
  if (captcha) return captcha;

  try {
    const { auth } = await createClient();
    const { data, error } = await auth.signInWithPassword({
      email,
      password,
      options: { captchaToken },
    });
    if (error) return operationError(error) ?? INVALID_LOGIN;
    if (!data.session || !hasVerifiedEmail(data.user)) {
      if (data.session) await auth.signOut({ scope: "local" });
      return INVALID_LOGIN;
    }
    return { kind: "navigate", to: authDestination(next) };
  } catch {
    return UNAVAILABLE;
  }
}

export async function register(form: FormData): Promise<AuthResult> {
  const parsed = parseForm(authInputs.signup, form);
  if (!parsed.success) return invalidInput(parsed.error);
  const origin = await trustedOrigin();
  if (!origin) return UNAVAILABLE;
  const { email, password, firstName, lastName, captchaToken } = parsed.data;
  const captcha = captchaError(captchaToken);
  if (captcha) return captcha;

  try {
    const { auth } = await createClient();
    const { data, error } = await auth.signUp({
      email,
      password,
      options: {
        captchaToken,
        emailRedirectTo: new URL("/auth/verify/link", origin).href,
        data: { first_name: firstName, last_name: lastName, name: `${firstName} ${lastName}` },
      },
    });
    if (error?.code === "weak_password") {
      return {
        kind: "error",
        field: "password",
        message: "Choose a stronger password that meets the requirements.",
      };
    }
    if (error) return emailRequestError(error);
    if (data.session) {
      // Confirmation must be enabled at the provider. Never accept an auto-confirmed signup session.
      await auth.signOut({ scope: "local" });
      return UNAVAILABLE;
    }
    return { kind: "sent" };
  } catch {
    return UNAVAILABLE;
  }
}

export async function resendSignupLink(form: FormData): Promise<AuthResult> {
  const parsed = parseForm(authInputs.resend, form);
  if (!parsed.success) return invalidInput(parsed.error);
  const origin = await trustedOrigin();
  if (!origin) return UNAVAILABLE;
  const { email, captchaToken } = parsed.data;
  const captcha = captchaError(captchaToken);
  if (captcha) return captcha;
  try {
    const { auth } = await createClient();
    const { error } = await auth.resend({
      email,
      type: "signup",
      options: { captchaToken, emailRedirectTo: new URL("/auth/verify/link", origin).href },
    });
    return error ? emailRequestError(error) : { kind: "sent" };
  } catch {
    return UNAVAILABLE;
  }
}

export async function confirmSignupLink(): Promise<AuthResult> {
  const origin = await trustedOrigin();
  if (!origin) return UNAVAILABLE;
  const token = emailLinkToken((await cookies()).get(PENDING_SIGNUP_COOKIE)?.value ?? null);
  if (!token) return INVALID_VERIFICATION;

  try {
    // Verify email ownership without replacing an existing browser session.
    const auth = createEmailLinkAuth();
    const { data, error } = await auth.verifyOtp({ type: "signup", token_hash: token });
    if (error && isUnavailable(error)) return UNAVAILABLE;
    await clearAuthLinkCookie(PENDING_SIGNUP_COOKIE, origin);
    if (data.session) await auth.signOut({ scope: "local" });
    if (error || !hasVerifiedEmail(data.user)) return INVALID_VERIFICATION;
    return { kind: "navigate", to: "/auth/login?notice=email-verified" };
  } catch {
    return UNAVAILABLE;
  }
}

export async function googleSignIn(destination: unknown): Promise<AuthResult> {
  const origin = await trustedOrigin();
  if (
    !origin ||
    (destination !== undefined && (typeof destination !== "string" || destination.length > 80))
  )
    return UNAVAILABLE;
  const callback = new URL("/auth/callback", origin);
  callback.searchParams.set("next", authDestination(destination));

  try {
    const { auth } = await createClient();
    const { error, data } = await auth.signInWithOAuth({
      provider: "google",
      options: {
        scopes: "openid email profile",
        redirectTo: callback.href,
        skipBrowserRedirect: true,
      },
    });
    if (error || !data.url) return UNAVAILABLE;
    const authorizationUrl = new URL(data.url);
    const projectUrl = new URL(
      `${getPublicSupabaseConfig().url.replace(/\/$/, "")}/auth/v1/authorize`,
    );
    if (
      authorizationUrl.origin !== projectUrl.origin ||
      authorizationUrl.pathname !== projectUrl.pathname ||
      authorizationUrl.username ||
      authorizationUrl.password ||
      authorizationUrl.hash
    )
      return UNAVAILABLE;
    return { kind: "navigate", to: authorizationUrl.href };
  } catch {
    return UNAVAILABLE;
  }
}

export async function requestPasswordRecovery(form: FormData): Promise<AuthResult> {
  const parsed = parseForm(authInputs.emailRequest, form);
  if (!parsed.success) return invalidInput(parsed.error);
  const origin = await trustedOrigin();
  const key = getRecoverySigningKey();
  if (!origin || !key) return UNAVAILABLE;
  const { email, captchaToken } = parsed.data;
  const captcha = captchaError(captchaToken);
  if (captcha) return captcha;

  try {
    const link = new URL("/auth/recovery/link", origin);
    link.searchParams.set("state", createRecoveryState(key, email));
    // This email contains a token hash, so a PKCE verifier in the requesting browser is unnecessary.
    const { error } = await createEmailLinkAuth().resetPasswordForEmail(email, {
      redirectTo: link.href,
      captchaToken,
    });
    return error ? emailRequestError(error) : { kind: "sent" };
  } catch {
    return UNAVAILABLE;
  }
}

export async function confirmPasswordRecovery(): Promise<AuthResult> {
  const origin = await trustedOrigin();
  const key = getRecoverySigningKey();
  if (!origin || !key) return UNAVAILABLE;
  const pending = readPendingRecovery(key, (await cookies()).get(PENDING_RECOVERY_COOKIE)?.value);
  if (!pending) return RECOVERY_ERROR;

  try {
    // Isolate verification from the browser session until the purpose and recipient are verified.
    const verifier = createEmailLinkAuth();
    const { data, error } = await verifier.verifyOtp({
      type: "recovery",
      token_hash: pending.token,
    });
    if (error && isUnavailable(error)) return UNAVAILABLE;
    await clearAuthLinkCookie(PENDING_RECOVERY_COOKIE, origin);
    if (
      error ||
      !data.session ||
      !hasVerifiedEmail(data.user) ||
      !matchesRecoveryRecipient(key, pending.recipient, data.user.email)
    ) {
      if (data.session) await verifier.signOut({ scope: "local" });
      return RECOVERY_ERROR;
    }
    const { auth } = await createClient();
    const { data: installed, error: installError } = await auth.setSession({
      access_token: data.session.access_token,
      refresh_token: data.session.refresh_token,
    });
    if (installError || !installed.session || installed.user?.id !== data.user.id)
      return UNAVAILABLE;
    await setRecoveryProof("reset", origin, key, data.user.id, installed.session.access_token);
    return { kind: "navigate", to: "/auth/reset-password" };
  } catch {
    return UNAVAILABLE;
  }
}

export async function resetPassword(form: FormData): Promise<AuthResult> {
  const parsed = parseForm(authInputs.reset, form);
  if (!parsed.success) return invalidInput(parsed.error);
  if (!(await trustedOrigin())) return UNAVAILABLE;

  try {
    const supabase = await createClient();
    const proof = await getRecoveryProof(supabase);
    if (!proof || proof.stage !== "reset") return RECOVERY_ERROR;
    const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
    if (error)
      return (
        operationError(error) ?? {
          kind: "error",
          field: "password",
          message: "Choose a different password that meets the requirements.",
        }
      );
    await setRecoveryProof("finish", proof.origin, proof.key, proof.userId, proof.token);
    return finishRecovery(supabase, proof.origin);
  } catch {
    return UNAVAILABLE;
  }
}

async function finishRecovery(
  supabase: Awaited<ReturnType<typeof createClient>>,
  origin: string,
): Promise<AuthResult> {
  try {
    const { error } = await supabase.auth.signOut({ scope: "global" });
    if (error) return { kind: "cleanup" };
    await clearRecoveryProof(origin);
    return { kind: "navigate", to: "/auth/login?notice=password-reset" };
  } catch {
    return { kind: "cleanup" };
  }
}

export async function retryRecoveryLogout(): Promise<AuthResult> {
  if (!(await trustedOrigin())) return UNAVAILABLE;
  try {
    const supabase = await createClient();
    const proof = await getRecoveryProof(supabase);
    if (proof?.stage !== "finish") return RECOVERY_ERROR;
    return finishRecovery(supabase, proof.origin);
  } catch {
    return UNAVAILABLE;
  }
}

export async function logout(form: FormData): Promise<AuthResult> {
  const parsed = parseForm(authInputs.logout, form);
  if (!parsed.success) return invalidInput(parsed.error);
  const origin = await trustedOrigin();
  if (!origin) return UNAVAILABLE;
  try {
    const { auth } = await createClient();
    if (parsed.data.scope === "global") {
      const { data, error } = await auth.getUser();
      if (error || !hasVerifiedEmail(data.user))
        return { kind: "error", message: "Sign in again before ending all sessions." };
    }
    const { error } = await auth.signOut({ scope: parsed.data.scope });
    if (error) return { kind: "error", message: "Sign-out couldn’t be confirmed. Try again." };
    await clearRecoveryProof(origin);
    await clearAuthLinkCookie(PENDING_RECOVERY_COOKIE, origin);
    return { kind: "navigate", to: "/auth/login" };
  } catch {
    return UNAVAILABLE;
  }
}
