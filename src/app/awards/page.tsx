import Link from "next/link";
import { getPlayerId } from "@/lib/session";
import { podiumResults } from "@/lib/podium-results";
import Podium from "./podium";
import type { Award } from "./render";
import "./awards.css";

export default async function AwardsPage({ searchParams }: { searchParams: Promise<{ event?: string }> }) {
  const player = await getPlayerId();
  const { event } = await searchParams;
  const eventId = typeof event === "string" ? event : "";
  const awards: Award[] = player ? await podiumResults(player, eventId) : [];
  return (
    <main className="sc-awards">
      <nav><Link href="/lobby">‹ Lobby</Link><h1>My podium</h1><Link href="/me">My Data</Link></nav>
      {awards.length ? <Podium key={awards[0].id} awards={awards} /> :
        <p>{player ? "Your top-three finishes will appear here when the tournament ends." : "Log in to see your tournament posters."}</p>}
    </main>
  );
}
