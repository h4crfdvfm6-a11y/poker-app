-- Bounty Hunters (progressive knockout) tournaments.
-- bounty_pct: part of each buy-in that becomes a bounty on that player (0 = normal tournament).
-- bounty: the bounty on this player's head now; bounties_won: club chips paid to them for knockouts.
alter table tournaments add column if not exists bounty_pct int not null default 0;
alter table tournament_entries add column if not exists bounty numeric(14, 2) not null default 0;
alter table tournament_entries add column if not exists bounties_won numeric(14, 2) not null default 0;
