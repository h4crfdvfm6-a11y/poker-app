import type { Metadata } from "next";
import { LegalPage, SUPPORT_EMAIL } from "../legal-page";

export const metadata: Metadata = { title: "Privacy · Shark Club" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy" updated="20 December 2026">
      <p>
        Shark Club – Poker Simulator is a free-play poker app. There is no real money in it: chips cannot be bought,
        sold, cashed out or swapped for anything of value. This page explains what we keep about you and why.
      </p>

      <h2>What we keep</h2>
      <ul>
        <li>Your username, the name you show at the tables and the clubs you belong to.</li>
        <li>Your password, stored only as a one-way scrambled code (we can never read it).</li>
        <li>Your play chips, the hands you play, your results and the club fees on your hands.</li>
        <li>The looks you pick (avatar, table colour, cards) and chip requests you send.</li>
        <li>Reports you make about a player or a club, and the reason you give.</li>
        <li>For club owners who turn on alerts: the phone notification address their browser gives us.</li>
      </ul>

      <h2>Why we keep it</h2>
      <ul>
        <li>To run the games, keep the chips right and show your hand history and stats.</li>
        <li>So club owners and managers can run their club (members, chips, club data).</li>
        <li>To keep the app safe: stop cheating, abuse and too many login attempts.</li>
      </ul>

      <h2>Cookies</h2>
      <p>
        We use one small cookie to keep you logged in, and your phone remembers your table looks. There are no
        advertising or tracking cookies, and we don&apos;t sell or share your data with advertisers.
      </p>

      <h2>Who can see it</h2>
      <p>
        Other players see your table name, avatar and the cards shown at a showdown. Your club&apos;s owner and
        managers see your chips, results and fees in their club. The app runs on Vercel (hosting) and Neon
        (database), both in or near London, who store the data for us.
      </p>

      <h2>How long we keep it</h2>
      <p>
        We keep your account while you use it. Ask us and we will delete your account and the data linked to it,
        apart from records we need to keep the club&apos;s chip totals correct, which are kept without your name.
      </p>

      <h2>Your rights</h2>
      <p>
        Under UK data law you can ask for a copy of your data, ask us to correct or delete it, or object to how we
        use it. Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. You can also complain to the
        Information Commissioner&apos;s Office (ico.org.uk).
      </p>

      <h2>Age</h2>
      <p>Shark Club is only for people aged 18 or over.</p>
    </LegalPage>
  );
}
