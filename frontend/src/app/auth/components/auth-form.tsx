"use client";

import type { TurnstileInstance } from "@marsidev/react-turnstile" with {
  "resolution-mode": "import",
};
import { Eye, EyeOff } from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  confirmPasswordRecovery,
  googleSignIn,
  logout,
  passwordSignIn,
  register,
  requestEmailCode,
  requestPasswordRecovery,
  resendEmailCode,
  resetPassword,
  retryRecoveryLogout,
  verifyEmailCode,
  type AuthResult,
} from "../flows";

const Turnstile = dynamic(
  () => import("@marsidev/react-turnstile").then((module) => module.Turnstile),
  { ssr: false },
);

type Screen =
  "login" | "signup" | "verify" | "forgot" | "confirm" | "reset" | "cleanup" | "logout-all";
type Props = { screen: Screen; next?: string; notice?: string; captchaSiteKey?: string };
type ErrorResult = Extract<AuthResult, { kind: "error" }>;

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
          Use at least 12 characters and up to 72 UTF-8 bytes. A passphrase is welcome.
        </p>
      )}
    </div>
  );
}

function maskedEmail(email: string) {
  const at = email.lastIndexOf("@");
  return `${[...email.slice(0, at)][0]}•••${email.slice(at)}`;
}

const SCREEN_COPY = {
  login: { title: "Welcome back", description: "Sign in to your BulkMailer account." },
  signup: {
    title: "Create an account",
    description: "Start preparing personalized email campaigns.",
  },
  verify: {
    title: "Verify your email",
    description: "Use the six-digit code from your registration email.",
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
  const [activeScreen, setActiveScreen] = useState(screen);
  const [method, setMethod] = useState<"password" | "code">("password");
  const [step, setStep] = useState<"form" | "code" | "sent">("form");
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaFailed, setCaptchaFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ErrorResult>();
  const [seconds, setSeconds] = useState(0);
  const [feedback, setFeedback] = useState("");
  const running = useRef(false);
  const errorBox = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);
  const captcha = useRef<TurnstileInstance>(null);
  const isCounting = seconds > 0;

  useEffect(() => {
    if (!isCounting) return;
    const timer = window.setInterval(() => setSeconds((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [isCounting]);
  useEffect(() => {
    if (error) errorBox.current?.focus();
  }, [error]);
  useEffect(() => {
    if (previousStep.current !== step) heading.current?.focus();
    previousStep.current = step;
  }, [step]);

  async function run(operation: () => Promise<AuthResult>, usesCaptcha = false) {
    if (running.current) return;
    running.current = true;
    setPending(true);
    setError(undefined);
    setFeedback("");
    try {
      const result = await operation();
      switch (result.kind) {
        case "error":
          setError(result);
          break;
        case "navigate":
          window.location.assign(result.to);
          return;
        case "sent":
          setStep("sent");
          break;
        case "cleanup":
          setActiveScreen("cleanup");
          break;
        case "code":
          if (step === "code") setFeedback("If eligible, a new code is on its way.");
          setSeconds(60);
          setStep("code");
      }
    } catch {
      setError({
        kind: "error",
        message: "Authentication is temporarily unavailable. Try again shortly.",
      });
    } finally {
      if (usesCaptcha) {
        setCaptchaToken("");
        captcha.current?.reset();
      }
      setPending(false);
      running.current = false;
    }
  }

  function addCaptcha(form: FormData) {
    if (captchaToken) form.set("captchaToken", captchaToken);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const password = form.elements.namedItem("password");
    if (password instanceof HTMLInputElement) password.value = "";

    if (step === "code") {
      values.set("email", email);
      values.set(
        "flow",
        activeScreen === "signup" || activeScreen === "verify" ? "signup" : "login",
      );
      if (next) values.set("next", next);
      void run(() => verifyEmailCode(values));
      return;
    }
    switch (activeScreen) {
      case "verify":
        setError(undefined);
        setStep("code");
        return;
      case "confirm":
        void run(confirmPasswordRecovery);
        return;
      case "reset":
        void run(() => resetPassword(values));
        return;
      case "cleanup":
        void run(retryRecoveryLogout);
        return;
      case "logout-all":
        values.set("scope", "global");
        void run(() => logout(values));
        return;
    }
    if (next) values.set("next", next);
    addCaptcha(values);
    if (activeScreen === "signup") void run(() => register(values), true);
    else if (activeScreen === "forgot") void run(() => requestPasswordRecovery(values), true);
    else if (method === "code") void run(() => requestEmailCode(values), true);
    else void run(() => passwordSignIn(values), true);
  }

  function resend() {
    const values = new FormData();
    values.set("email", email);
    values.set("flow", activeScreen === "signup" || activeScreen === "verify" ? "signup" : "login");
    addCaptcha(values);
    void run(() => resendEmailCode(values), true);
  }

  const login = activeScreen === "login";
  const signup = activeScreen === "signup";
  const verify = activeScreen === "verify";
  const forgot = activeScreen === "forgot";
  const code = step === "code";
  const sent = step === "sent";
  const emailEntry = !code && !sent && (login || signup || forgot || verify);
  const emailCode = login && method === "code";
  const showCaptcha = captchaSiteKey && ((emailEntry && !verify) || code);
  const blockedByCaptcha = Boolean(showCaptcha && !captchaToken);
  const invalid = (field: ErrorResult["field"]) => error?.field === field;
  const title = code
    ? signup || verify
      ? "Verify your email"
      : "Enter your sign-in code"
    : sent
      ? "Check your inbox"
      : emailCode
        ? "Sign in with an email code"
        : SCREEN_COPY[activeScreen].title;
  const description = code
    ? verify
      ? `Enter the code from your registration email for ${maskedEmail(email)}.`
      : `If eligible, a six-digit code was sent to ${maskedEmail(email)}.`
    : sent
      ? "If an account can use this address, we’ll send a link to reset the password."
      : emailCode
        ? "We’ll email a six-digit code to your sign-in address."
        : SCREEN_COPY[activeScreen].description;
  const submitLabel = code
    ? "Verify code"
    : verify
      ? "Enter verification code"
      : signup
        ? "Create account"
        : forgot
          ? "Send reset link"
          : emailCode
            ? "Send sign-in code"
            : login
              ? "Sign in"
              : activeScreen === "confirm"
                ? "Continue to reset"
                : activeScreen === "reset"
                  ? "Reset password"
                  : activeScreen === "cleanup"
                    ? "Try signing out again"
                    : "Sign out on all devices";
  const passwordField = emailEntry && (signup || (login && !emailCode));

  return (
    <section className="auth-panel" aria-labelledby="auth-heading">
      <header className="auth-intro">
        <h1 id="auth-heading" ref={heading} tabIndex={-1}>
          {title}
        </h1>
        <p>{description}</p>
      </header>
      {notice && step === "form" && (
        <p role="status" className="auth-status">
          {notice}
        </p>
      )}
      {error && (
        <div ref={errorBox} id="auth-error" className="auth-error" role="alert" tabIndex={-1}>
          {error.message}
        </div>
      )}
      {feedback && (
        <p role="status" className="auth-status">
          {feedback}
        </p>
      )}

      {!sent && (
        <>
          {!code && (signup || (login && !emailCode)) && (
            <>
              <button
                type="button"
                className="auth-google"
                disabled={pending}
                onClick={() => void run(() => googleSignIn(next))}
              >
                <Image src="/google.svg" width={18} height={18} alt="" /> Continue with Google
              </button>
              <div className="auth-divider">
                <span>or use email</span>
              </div>
            </>
          )}
          <form onSubmit={submit} aria-busy={pending}>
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
                      autoComplete={login && !emailCode ? "username" : "email"}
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
                {(passwordField || activeScreen === "reset") && (
                  <PasswordField
                    isNew={signup || activeScreen === "reset"}
                    invalid={invalid("password")}
                  />
                )}
                {passwordField && login && (
                  <Link className="auth-align-end" href="/auth/forgot-password">
                    Forgot password?
                  </Link>
                )}
                {code && (
                  <div className="auth-field">
                    <label htmlFor="auth-code">Six-digit code</label>
                    <input
                      id="auth-code"
                      name="code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      required
                      pattern="[0-9]{6}"
                      maxLength={6}
                      className="auth-code"
                      aria-invalid={invalid("code")}
                      aria-describedby={invalid("code") ? "auth-error" : undefined}
                    />
                  </div>
                )}
                <button type="submit" className="auth-primary" disabled={!code && blockedByCaptcha}>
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
              {captchaFailed && (
                <p role="alert">Security check unavailable. Reload the page and try again.</p>
              )}
            </div>
          )}
        </>
      )}

      <footer className="auth-options">
        {code ? (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setStep("form");
                setError(undefined);
                setFeedback("");
              }}
            >
              Change email address
            </button>
            <button
              type="button"
              disabled={pending || isCounting || blockedByCaptcha}
              onClick={resend}
            >
              {isCounting ? `Resend in ${seconds}s` : "Resend code"}
            </button>
            {login && <Link href="/auth/verify">Verify a new account</Link>}
          </>
        ) : login ? (
          <>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setMethod(emailCode ? "password" : "code");
                setError(undefined);
              }}
            >
              {emailCode ? "Sign in with a password" : "Sign in with an email code"}
            </button>
            <span>
              New to BulkMailer? <Link href="/auth/signup">Create an account</Link>
            </span>
            <Link href="/auth/verify">Verify a new account</Link>
          </>
        ) : signup ? (
          <span>
            Already have an account? <Link href="/auth/login">Sign in</Link>
          </span>
        ) : activeScreen === "logout-all" ? (
          <Link href="/dashboard">Cancel</Link>
        ) : (
          <Link href="/auth/login">Back to sign in</Link>
        )}
      </footer>
    </section>
  );
}
