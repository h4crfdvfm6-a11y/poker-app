import { sql } from "./db";
import type { Award } from "../app/awards/render";

export function elapsed(seconds: number | null) {
  if (seconds == null || seconds < 0) return "";
  const s = Math.floor(seconds);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map(n => String(n).padStart(2, "0")).join(":");
}

export async function podiumResults(player: string, eventId: string): Promise<Award[]> {
  const rows = await sql<{
    id: string; title: string; name: string; place: 1 | 2 | 3; played: string | null;
    players: number; prize: string; bounties: string; seconds: number | null;
    loss: string | null; best: string | null; last: string | null;
  }>(
    `select t.id, t.title, m.display_name as name, e.finish_place as place, e.busted_at as played,
       e.prize, e.bounties_won as bounties,
       (select count(*)::int from tournament_entries f where f.tournament_id=t.id) as players,
       case when c.created_at is not null then extract(epoch from (e.busted_at - greatest(c.created_at,e.registered_at)))::float8 end as seconds,
       h.loss_cards as loss, h.best_cards as best, h.last_cards as last
     from tournament_entries e join tournaments t on t.id=e.tournament_id
       join members m on m.id=e.member_id
       left join cash_tables c on c.id=t.table_id
       left join tournament_highlights h on h.tournament_id=e.tournament_id and h.member_id=e.member_id
     where e.member_id=$1 and e.finish_place between 1 and 3 and t.status='finished'
     order by (t.id::text=$2) desc nulls last, e.busted_at desc nulls last, t.id limit 50`,
    [player, eventId || null],
  );
  return rows.map(r => {
    const date = r.played ? new Date(r.played) : null;
    const timeZone = "Europe/London";
    return {
      id: r.id, title: r.title, name: r.name, place: r.place, players: r.players,
      prize: Number(r.prize), bounties: Number(r.bounties), duration: elapsed(r.seconds),
      date: date ? date.toLocaleDateString("en-GB", { day:"numeric", month:"long", year:"numeric", timeZone }) +
        "    ·    " + date.toLocaleTimeString("en-GB", { hour:"2-digit", minute:"2-digit", timeZone }) : "",
      cards: [r.loss, r.best, r.last].map(s => s ? s.split(" ") : []),
    };
  });
}
