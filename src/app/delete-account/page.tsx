import type { Metadata } from "next";
import { LegalPage, SUPPORT_EMAIL } from "../legal-page";
import { DeleteAccount } from "./delete-account";

export const metadata: Metadata = { title: "Delete your account · Shark Club" };

export default function DeleteAccountPage() {
  return (
    <LegalPage title="Delete your account" updated="28 December 2026">
      <p>You can delete your Shark Club – Poker Simulator account here, or in the app under My Data.</p>
      <DeleteAccount web />

      <h2>What is deleted</h2>
      <ul>
        <li>Your username, password and table name.</li>
        <li>Your club memberships, looks, chip requests and reports.</li>
        <li>The chips you have left.</li>
      </ul>

      <h2>What is kept</h2>
      <p>
        Chip records and hand history the club needs for its totals are kept without your name. They show as
        &quot;Deleted player&quot;.
      </p>

      <h2>Can&apos;t log in?</h2>
      <p>
        Email <a href={`mailto:${SUPPORT_EMAIL}?subject=Delete%20my%20account`}>{SUPPORT_EMAIL}</a> with your username
        and ask us to delete your account. We will check it&apos;s you first.
      </p>
    </LegalPage>
  );
}
