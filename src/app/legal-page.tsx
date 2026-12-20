import Link from "next/link";
import type { ReactNode } from "react";
import "./admin/hub.css";
import "./legal.css";

/** Shared navy page for Privacy, Terms and Support. */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <main className="hub">
      <header className="hub-top">
        <Link href="/lobby" className="hub-back" aria-label="Back to the club">
          ‹
        </Link>
        <h1>{title}</h1>
        <span />
      </header>
      <article className="lg">
        <p className="hub-muted">Last updated {updated}</p>
        {children}
        <nav className="lg-links">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/support">Support</Link>
        </nav>
      </article>
    </main>
  );
}

export const SUPPORT_EMAIL = "support@sharkclub.uk";
