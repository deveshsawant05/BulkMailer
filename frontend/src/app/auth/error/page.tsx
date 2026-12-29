import Link from "next/link";
import { CircleAlert } from "lucide-react";

export default async function AuthErrorPage({ searchParams }: PageProps<"/auth/error">) {
  const { issue } = await searchParams;
  const recovery = issue === "recovery";
  const signup = issue === "signup";
  const verification = issue === "verification";
  const title = recovery
    ? "Reset link unavailable"
    : signup
      ? "Verification link unavailable"
      : verification
        ? "Verify your email"
        : "Couldn’t sign you in";
  const message = recovery
    ? "This link may have expired or already been used. Request a new reset link."
    : signup
      ? "This link may have expired or already been used. Request a new verification link."
      : verification
        ? "Confirm your email address before using BulkMailer."
        : "Google sign-in was cancelled or couldn’t be completed. Try again or sign in with email.";
  return (
    <section
      className={signup || verification ? "auth-panel auth-panel--branded" : "auth-panel"}
      aria-labelledby="auth-heading"
    >
      <header className="auth-intro">
        <span className="auth-screen-icon" aria-hidden="true">
          <CircleAlert size={25} strokeWidth={1.65} />
        </span>
        <h1 id="auth-heading">{title}</h1>
        <p>{message}</p>
      </header>
      <Link
        className="auth-primary auth-action-link"
        href={
          recovery
            ? "/auth/forgot-password"
            : signup || verification
              ? "/auth/verify"
              : "/auth/login"
        }
      >
        {recovery || signup || verification ? "Request a new link" : "Back to sign in"}
      </Link>
    </section>
  );
}
