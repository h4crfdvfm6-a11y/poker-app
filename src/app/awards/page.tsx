import Link from "next/link";
import { getPlayerId } from "@/lib/session";
import { sql } from "@/lib/db";
import Podium from "./podium";
import type { Award } from "./render";
import "./awards.css";

export default async function AwardsPage({ searchParams }: { searchParams: Promise<{ event?: string }> }) {
  const player = await getPlayerId();
  const { event } = await searchParams;
  const eventId = typeof event === "string" ? event : "";
  const rows = player ? await sql<{
    id: string; title: string; name: string; place: 1 | 2 | 3; played: string | null;
  }>(
    `select t.id, t.title, m.display_name as name, e.finish_place as place, e.busted_at as played
       from tournament_entries e join tournaments t on t.id = e.tournament_id
       join members m on m.id = e.member_id
      where e.member_id = $1 and e.finish_place between 1 and 3 and t.status = 'finished'
      order by (t.id::text = $2) desc nulls last, e.busted_at desc nulls last, t.id
      limit 50`, [player, eventId || null],
  ) : [];
  const awards: Award[] = rows.map(row => ({
    id: row.id, title: row.title, place: row.place, name: row.name,
    date: row.played ? new Date(row.played).toLocaleDateString("en-GB", {
      day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London",
    }) : "",
  }));
  return (
    <main className="sc-awards">
      <nav><Link href="/lobby">‹ Lobby</Link><h1>My podium</h1><Link href="/me">My Data</Link></nav>
      {awards.length ? <Podium key={awards[0].id} awards={awards} /> :
        <p>{player ? "Your top-three finishes will appear here when the tournament ends." : "Log in to see your tournament posters."}</p>}
    </main>
  );
}
