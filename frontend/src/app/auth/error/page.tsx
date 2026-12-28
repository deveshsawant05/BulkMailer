import Link from "next/link";

export default async function AuthErrorPage({ searchParams }: PageProps<"/auth/error">) {
  const { issue } = await searchParams;
  const recovery = issue === "recovery";
  const verification = issue === "verification";
  const title = recovery
    ? "Reset link unavailable"
    : verification
      ? "Verify your email"
      : "Couldn’t sign you in";
  const message = recovery
    ? "This link may have expired or already been used. Request a new reset link."
    : verification
      ? "Confirm your email address before using BulkMailer."
      : "Google sign-in was cancelled or couldn’t be completed. Try again or sign in with email.";
  return (
    <section className="auth-panel" aria-labelledby="auth-heading">
      <header className="auth-intro">
        <h1 id="auth-heading">{title}</h1>
        <p>{message}</p>
      </header>
      <Link
        className="auth-primary auth-action-link"
        href={recovery ? "/auth/forgot-password" : "/auth/login"}
      >
        {recovery ? "Request a new link" : "Back to sign in"}
      </Link>
    </section>
  );
}
