import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, SUPPORT_EMAIL } from "../legal-page";

export const metadata: Metadata = { title: "Privacy · Shark Club" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy" updated="2 January 2027">
      <p>This is the privacy policy for Shark Club – Poker Simulator.</p>

      <h2>What we collect</h2>
      <ul>
        <li>What you give us: username, table name, password (stored scrambled), chip requests and reports.</li>
        <li>What the app records: your clubs, chips, hands, results and chosen looks.</li>
        <li>
          An optional country flag, only if you pick one. It is off until then. The app never guesses
          it. Other players can see the flag by your seat.
        </li>
        <li>Your internet (IP) address, to limit repeated login attempts.</li>
        <li>For club admins who turn on alerts: their phone&apos;s notification address.</li>
        <li>Cookies, only to keep you logged in and limit login attempts.</li>
      </ul>

      <h2>How we use it</h2>
      <p>Only to run the games and clubs and to keep the app safe. No adverts, no tracking, and we never sell it.</p>

      <h2>Who can see it</h2>
      <p>
        Players see your table name, looks, chosen flag and shown cards. Your club&apos;s admins see your chips and results. Our
        hosting and database providers store the data for us and must protect it.
      </p>

      <h2>Keeping and deleting it</h2>
      <p>
        We keep it while you have an account. To delete your account and data, open My Data and choose Delete my
        account, or use the <Link href="/delete-account">delete account page</Link>. You can also email us your
        username. Your username, password and table name are removed. Chip records the club needs are kept without
        your name.
      </p>

      <h2>Your rights</h2>
      <p>
        You can ask to see, correct or delete your data, or object to its use. You can also complain to the ICO
        (ico.org.uk).
      </p>

      <p>
        Contact: <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
      </p>
    </LegalPage>
  );
}
