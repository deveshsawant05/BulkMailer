"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { authDestination } from "@/lib/auth/routes";
import {
  confirmPasswordRecovery,
  confirmSignupLink,
  googleSignIn,
  logout,
  passwordSignIn,
  register,
  requestPasswordRecovery,
  resendSignupLink,
  resetPassword,
  retryRecoveryLogout,
  type AuthResult,
} from "./flows";

export type AuthScreen =
  | "login"
  | "signup"
  | "verify"
  | "resend"
  | "forgot"
  | "confirm"
  | "reset"
  | "cleanup"
  | "logout-all";

export type AuthFormState = {
  email?: string;
  firstName?: string;
  lastName?: string;
  step?: "sent";
  resetCaptcha?: boolean;
  error?: Extract<AuthResult, { kind: "error" }>;
};

const INVALID_FORM: AuthFormState = {
  error: { kind: "error", message: "Reload this page and try again." },
};

const FORM_PATHS: Record<AuthScreen, string> = {
  login: "/auth/login",
  signup: "/auth/signup",
  verify: "/auth/verify",
  resend: "/auth/verify",
  forgot: "/auth/forgot-password",
  confirm: "/auth/recovery",
  reset: "/auth/reset-password",
  cleanup: "/auth/reset-password",
  "logout-all": "/auth/logout-all",
};

function displayValue(form: FormData, field: string, limit: number) {
  const value = form.get(field);
  return typeof value === "string" && value.length <= limit ? value : undefined;
}

export async function submitAuthForm(
  screen: AuthScreen,
  next: string | undefined,
  _previous: AuthFormState,
  form: FormData,
): Promise<AuthFormState> {
  const htmlNavigation = (await headers()).get("accept")?.includes("text/html");
  function show(state: AuthFormState): AuthFormState {
    if (!htmlNavigation) return state;

    // Finish native submissions with a GET that carries only display options.
    const params = new URLSearchParams();
    if (next) params.set("next", authDestination(next));
    if (state.step) params.set("step", state.step);
    if (state.error) params.set("notice", "try-again");
    if (state.error && screen === "verify") redirect("/auth/error?issue=signup");
    if (state.error && screen === "confirm") redirect("/auth/error?issue=recovery");
    const path = Object.hasOwn(FORM_PATHS, screen) ? FORM_PATHS[screen] : "/auth/login";
    redirect(params.size ? `${path}?${params}` : path);
  }

  if (!(form instanceof FormData) || form.getAll("intent").length !== 1) {
    return show(INVALID_FORM);
  }
  const intent = form.get("intent");
  form.delete("intent");
  // React reserves this prefix for progressive Server Action form metadata.
  for (const key of new Set(form.keys())) {
    if (key.startsWith("$ACTION_")) form.delete(key);
  }

  const state: AuthFormState = {
    email: displayValue(form, "email", 254),
    firstName: displayValue(form, "firstName", 160),
    lastName: displayValue(form, "lastName", 160),
  };
  if (next && screen === "login") form.set("next", next);

  let result: AuthResult;
  if ((screen === "login" || screen === "signup") && intent === "google") {
    result = await googleSignIn(next);
  } else if (intent === "submit") {
    switch (screen) {
      case "login":
        state.resetCaptcha = true;
        result = await passwordSignIn(form);
        break;
      case "signup":
        state.resetCaptcha = true;
        result = await register(form);
        break;
      case "verify":
        result = await confirmSignupLink();
        break;
      case "resend":
        state.resetCaptcha = true;
        result = await resendSignupLink(form);
        break;
      case "forgot":
        state.resetCaptcha = true;
        result = await requestPasswordRecovery(form);
        break;
      case "confirm":
        result = await confirmPasswordRecovery();
        break;
      case "reset":
        result = await resetPassword(form);
        break;
      case "cleanup":
        result = await retryRecoveryLogout();
        break;
      case "logout-all":
        form.set("scope", "global");
        result = await logout(form);
        break;
      default:
        return show(INVALID_FORM);
    }
  } else {
    return show(INVALID_FORM);
  }

  switch (result.kind) {
    case "navigate":
      redirect(result.to);
    case "cleanup":
      redirect("/auth/reset-password");
    case "error":
      return show({ ...state, error: result });
    case "sent":
      return show({ step: "sent" });
  }
}
