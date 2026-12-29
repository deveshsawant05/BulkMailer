"use client";

import type { TurnstileInstance } from "@marsidev/react-turnstile" with {
  "resolution-mode": "import",
};
import { Eye, EyeOff, KeyRound, LogOut, MailCheck, Mail } from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/input";
import { submitAuthForm, type AuthFormState, type AuthScreen } from "../form-action";

const Turnstile = dynamic(
  () => import("@marsidev/react-turnstile").then((module) => module.Turnstile),
  { ssr: false },
);

type Props = { screen: AuthScreen; next?: string; notice?: string; captchaSiteKey?: string };
type ErrorField = NonNullable<AuthFormState["error"]>["field"];

function PasswordField({ isNew, invalid }: { isNew: boolean; invalid: boolean }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="auth-field">
      <label htmlFor="auth-password">{isNew ? "New password" : "Password"}</label>
      <div className="auth-password">
        <input
          id="auth-password"
          name="password"
          required
          maxLength={isNew ? 72 : 1024}
          type={visible ? "text" : "password"}
          autoComplete={isNew ? "new-password" : "current-password"}
          aria-invalid={invalid || undefined}
          aria-describedby={
            [isNew && "password-help", invalid && "auth-error"].filter(Boolean).join(" ") ||
            undefined
          }
        />
        <button
          type="button"
          className="auth-reveal"
          aria-label={visible ? "Hide password" : "Show password"}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
      {isNew && (
        <p id="password-help" className="auth-note">
          Use at least {MIN_PASSWORD_LENGTH} characters and up to 72 UTF-8 bytes.
        </p>
      )}
    </div>
  );
}

const SCREEN_COPY = {
  login: { title: "Welcome back", description: "Sign in to your BulkMailer account." },
  signup: {
    title: "Create an account",
    description: "Start preparing personalized email campaigns.",
  },
  verify: {
    title: "Verify your email",
    description: "Confirm your email address to activate your account.",
  },
  resend: {
    title: "Send a verification link",
    description: "Enter the email address you used to sign up.",
  },
  forgot: {
    title: "Forgot password?",
    description: "Enter your email to request a password reset link.",
  },
  confirm: {
    title: "Confirm password reset",
    description: "Continue to verify the link and choose a new password.",
  },
  reset: {
    title: "Choose a new password",
    description: "After resetting your password, sign in again on each device.",
  },
  cleanup: {
    title: "Finish signing out",
    description: "Your password changed. Try again to end your other sessions.",
  },
  "logout-all": {
    title: "Sign out on all devices?",
    description: "You’ll need to sign in again on this device and every other device.",
  },
};

export function AuthForm({ screen, next, notice, captchaSiteKey }: Props) {
  const params = useSearchParams();
  const queryStep = params.get("step");
  const initialState: AuthFormState = {
    step:
      queryStep === "sent" && (screen === "signup" || screen === "resend" || screen === "forgot")
        ? "sent"
        : undefined,
    error:
      params.get("notice") === "try-again"
        ? { kind: "error", message: "Check the form and try again." }
        : undefined,
  };
  const [state, action, pending] = useActionState(
    submitAuthForm.bind(null, screen, next),
    initialState,
  );
  const [email, setEmail] = useState(state.email ?? "");
  const [firstName, setFirstName] = useState(state.firstName ?? "");
  const [lastName, setLastName] = useState(state.lastName ?? "");
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaFailed, setCaptchaFailed] = useState(false);
  const errorBox = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(state.step);
  const captcha = useRef<TurnstileInstance>(null);
  const { error, step } = state;

  useEffect(() => {
    if (error) errorBox.current?.focus();
  }, [error]);
  useEffect(() => {
    if (previousStep.current !== step) heading.current?.focus();
    previousStep.current = step;
  }, [step]);
  const lastChallenge = useRef(state);
  useEffect(() => {
    if (lastChallenge.current !== state && state.resetCaptcha) {
      setCaptchaToken("");
      captcha.current?.reset();
    }
    lastChallenge.current = state;
  }, [state]);

  const login = screen === "login";
  const signup = screen === "signup";
  const forgot = screen === "forgot";
  const sent = step === "sent";
  const emailEntry = !sent && (login || signup || forgot || screen === "resend");
  const showCaptcha = captchaSiteKey && emailEntry;
  const blockedByCaptcha = Boolean(showCaptcha && !captchaToken);
  const invalid = (field: ErrorField) => error?.field === field;
  const title = sent ? "Check your inbox" : SCREEN_COPY[screen].title;
  const description = sent
    ? forgot
      ? "If an account can use this address, we’ll send a link to reset the password."
      : "If this address can be verified, we’ll send a verification link."
    : SCREEN_COPY[screen].description;
  const submitLabel = {
    login: "Sign in",
    signup: "Create account",
    verify: "Verify email",
    resend: "Send verification link",
    forgot: "Send reset link",
    confirm: "Continue to reset",
    reset: "Reset password",
    cleanup: "Try signing out again",
    "logout-all": "Sign out on all devices",
  }[screen];
  const passwordField = emailEntry && (signup || login);
  const split = (login || signup) && !sent;
  const branded = split || signup || forgot || screen === "verify" || screen === "resend";
  const ScreenIcon =
    sent || forgot || screen === "resend"
      ? Mail
      : screen === "verify"
        ? MailCheck
        : screen === "logout-all" || screen === "cleanup"
          ? LogOut
          : KeyRound;

  return (
    <section
      className={`auth-panel${branded ? " auth-panel--branded" : ""}${split ? " auth-panel--entry" : ""}`}
      aria-labelledby="auth-heading"
    >
      <header className="auth-intro">
        {!split && (
          <span className="auth-screen-icon" aria-hidden="true">
            <ScreenIcon size={25} strokeWidth={1.65} />
          </span>
        )}
        <h1 id="auth-heading" ref={heading} tabIndex={-1}>
          {title}
        </h1>
        <p>{description}</p>
      </header>
      {notice && !step && (
        <p role="status" className="auth-status">
          {notice}
        </p>
      )}
      {error && (
        <div ref={errorBox} id="auth-error" className="auth-error" role="alert" tabIndex={-1}>
          {error.message}
        </div>
      )}

      {!sent && (
        <>
          {(signup || login) && (
            <>
              <form action={action}>
                <input type="hidden" name="intent" value="google" />
                <button type="submit" className="auth-google" disabled={pending}>
                  <Image src="/google.svg" width={18} height={18} alt="" /> Continue with Google
                </button>
              </form>
              <div className="auth-divider">
                <span>or use email</span>
              </div>
            </>
          )}
          <form action={action} aria-busy={pending}>
            <input type="hidden" name="intent" value="submit" />
            {showCaptcha && captchaToken && (
              <input type="hidden" name="captchaToken" value={captchaToken} />
            )}
            <fieldset disabled={pending}>
              <div className="auth-fields">
                {emailEntry && signup && (
                  <div className="auth-names">
                    <div className="auth-field">
                      <label htmlFor="auth-first-name">First name</label>
                      <input
                        id="auth-first-name"
                        name="firstName"
                        autoComplete="given-name"
                        required
                        maxLength={160}
                        value={firstName}
                        onChange={(event) => setFirstName(event.target.value)}
                        aria-invalid={invalid("firstName")}
                        aria-describedby={invalid("firstName") ? "auth-error" : undefined}
                      />
                    </div>
                    <div className="auth-field">
                      <label htmlFor="auth-last-name">Last name</label>
                      <input
                        id="auth-last-name"
                        name="lastName"
                        autoComplete="family-name"
                        required
                        maxLength={160}
                        value={lastName}
                        onChange={(event) => setLastName(event.target.value)}
                        aria-invalid={invalid("lastName")}
                        aria-describedby={invalid("lastName") ? "auth-error" : undefined}
                      />
                    </div>
                  </div>
                )}
                {emailEntry && (
                  <div className="auth-field">
                    <label htmlFor="auth-email">Email address</label>
                    <input
                      id="auth-email"
                      name="email"
                      type="email"
                      autoComplete={login ? "username" : "email"}
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                      maxLength={254}
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      aria-invalid={invalid("email")}
                      aria-describedby={invalid("email") ? "auth-error" : undefined}
                    />
                  </div>
                )}
                {(passwordField || screen === "reset") && (
                  <PasswordField
                    isNew={signup || screen === "reset"}
                    invalid={invalid("password")}
                  />
                )}
                {passwordField && login && (
                  <Link className="auth-align-end" href="/auth/forgot-password">
                    Forgot password?
                  </Link>
                )}
                <button type="submit" className="auth-primary" disabled={blockedByCaptcha}>
                  {pending ? "Working…" : submitLabel}
                </button>
              </div>
            </fieldset>
          </form>
          {showCaptcha && (
            <div className="auth-captcha">
              <Turnstile
                ref={captcha}
                siteKey={captchaSiteKey}
                options={{ responseField: false, size: "flexible" }}
                onSuccess={(value) => {
                  setCaptchaToken(value);
                  setCaptchaFailed(false);
                }}
                onExpire={() => setCaptchaToken("")}
                onError={() => {
                  setCaptchaToken("");
                  setCaptchaFailed(true);
                }}
              />
              <noscript>Enable JavaScript to complete the security check.</noscript>
              {captchaFailed && (
                <p role="alert">Security check unavailable. Reload the page and try again.</p>
              )}
            </div>
          )}
        </>
      )}

      <footer className="auth-options">
        {sent && (signup || screen === "resend") && (
          <Link href="/auth/verify">Send a new verification link</Link>
        )}
        {login ? (
          <>
            <span>
              New to BulkMailer? <Link href="/auth/signup">Create an account</Link>
            </span>
            <Link href="/auth/verify">Resend verification link</Link>
          </>
        ) : signup ? (
          <span>
            Already have an account? <Link href="/auth/login">Sign in</Link>
          </span>
        ) : screen === "logout-all" ? (
          <Link href="/dashboard">Cancel</Link>
        ) : (
          <Link href="/auth/login">Back to sign in</Link>
        )}
      </footer>
    </section>
  );
}
