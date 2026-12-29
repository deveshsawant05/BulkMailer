import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import "./auth-design.css";

export const metadata = { title: "Account | BulkMailer", referrer: "same-origin" as const };

export default function AuthLayout({ children }: { children: ReactNode }) {
  const logo = (
    <Link href="/" className="auth-brand">
      <Image src="/BulkMailer.svg" alt="" width={30} height={30} priority />
      <span>BulkMailer</span>
    </Link>
  );

  return (
    <main className="auth-experience">
      <header className="auth-topbar">
        {logo}
        <Link href="/" className="auth-home">
          <ArrowLeft size={16} aria-hidden="true" /> Back to home
        </Link>
      </header>
      <div className="auth-brand-panel">
        {logo}
        <div className="auth-brand-message">
          <p>
            A personal touch
            <br />
            in every email.
          </p>
          <p>
            Create personalized email templates, manage campaigns, and follow sending progress in
            one workspace.
          </p>
        </div>
      </div>
      <div className="auth-content">{children}</div>
      <footer className="auth-footer">
        <Link href="/privacy-policy">Privacy</Link>
        <Link href="/terms-of-service">Terms</Link>
      </footer>
    </main>
  );
}
