import type { Metadata } from "next";
import { LegalPage, SUPPORT_EMAIL } from "../legal-page";

export const metadata: Metadata = { title: "Terms · Shark Club" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms" updated="24 December 2026">
      <p>By using Shark Club you agree to these terms.</p>
      <ul>
        <li>Shark Club is free to play. There is no real money and there are no prizes.</li>
        <li>Chips have no value. They can&apos;t be bought, sold or cashed out.</li>
        <li>You must be 18 or over.</li>
        <li>One account per person.</li>
        <li>No cheating or working together with other players.</li>
        <li>No abuse or offensive names. You can report a player from the table menu.</li>
        <li>We can remove anyone who breaks these rules.</li>
        <li>The app may change, stop or have faults, and chips may be reset.</li>
      </ul>
      <p>
        Contact: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
      </p>
    </LegalPage>
  );
}
