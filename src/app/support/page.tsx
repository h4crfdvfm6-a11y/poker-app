import type { Metadata } from "next";
import { LegalPage, SUPPORT_EMAIL } from "../legal-page";

export const metadata: Metadata = { title: "Support · Shark Club" };

export default function SupportPage() {
  return (
    <LegalPage title="Support" updated="20 December 2026">
      <p>
        Need help? Email <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> and tell us your username and what
        happened. We usually reply within two days.
      </p>

      <h2>Common questions</h2>
      <h3>How do I get chips?</h3>
      <p>Chips come from your club. In the lobby, tap Ask for chips, or ask your club&apos;s owner.</p>
      <h3>I forgot my password</h3>
      <p>Email us your username. Once your club&apos;s owner confirms it&apos;s you, we will help you set a new one.</p>
      <h3>I was taken off a table</h3>
      <p>
        If you go to the lobby, leave the app, or sit out for too long, your seat is given up and your chips go back
        to your balance. The table shows the reason.
      </p>
      <h3>Is this real money?</h3>
      <p>No. Shark Club is free play only. Chips have no money value and can&apos;t be cashed out.</p>
      <h3>How do I report a player?</h3>
      <p>Open the ☰ menu at the table and choose Report a player.</p>
      <h3>How do I delete my account?</h3>
      <p>Email us your username and ask for it to be deleted. We will check it&apos;s you first.</p>

      <h2>Playing too much?</h2>
      <p>
        Even without money, take breaks. If gambling of any kind is a worry for you or someone you know, free help
        is available from GamCare (gamcare.org.uk, 0808 8020 133).
      </p>
    </LegalPage>
  );
}
