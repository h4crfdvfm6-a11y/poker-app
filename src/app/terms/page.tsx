import type { Metadata } from "next";
import { LegalPage, SUPPORT_EMAIL } from "../legal-page";

export const metadata: Metadata = { title: "Terms · Shark Club" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms" updated="20 December 2026">
      <p>By using Shark Club – Poker Simulator you agree to these terms.</p>

      <h2>Free play only</h2>
      <ul>
        <li>All chips are play chips. They have no money value.</li>
        <li>Chips can&apos;t be bought, sold, cashed out, or traded for money, goods or anything else.</li>
        <li>The £ sign is only there to make practice feel real. It is not real money.</li>
        <li>Selling or buying chips or accounts, inside or outside the app, is not allowed.</li>
      </ul>

      <h2>Who can play</h2>
      <p>You must be 18 or over. One account per person. Keep your password to yourself.</p>

      <h2>Clubs</h2>
      <p>
        Club owners and managers run their own club: who joins, the tables, the fees and the chips they send out.
        Shark Club can pause a club or remove a player who breaks these terms.
      </p>

      <h2>Fair play</h2>
      <ul>
        <li>No cheating, teaming up, using bots or programs to play for you, or using more than one account.</li>
        <li>Be polite. No abuse, hate, or offensive names or pictures.</li>
        <li>Use Report a player in the table menu if something is wrong.</li>
      </ul>
      <p>Some tables have computer players (bots) to keep the games going.</p>

      <h2>The app</h2>
      <p>
        We try to keep the app running and the games fair, but we can&apos;t promise it will always be available
        or free of mistakes. Chips may be reset for testing or after a fault. We may change these terms, and we
        will show the new date at the top.
      </p>

      <h2>Contact</h2>
      <p>
        Questions: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
      </p>
    </LegalPage>
  );
}
