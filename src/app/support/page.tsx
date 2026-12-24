import type { Metadata } from "next";
import { LegalPage, SUPPORT_EMAIL } from "../legal-page";

export const metadata: Metadata = { title: "Support · Shark Club" };

export default function SupportPage() {
  return (
    <LegalPage title="Support" updated="24 December 2026">
      <p>
        For help with Shark Club – Poker Simulator, email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> with
        your username.
      </p>
      <h2>Forgot your password</h2>
      <p>Email us your username.</p>
      <h2>Delete your account</h2>
      <p>Email us your username and ask us to delete it. We will check it&apos;s you first.</p>
    </LegalPage>
  );
}
