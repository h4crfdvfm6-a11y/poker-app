-- Multi-table tournaments: each tournament table knows its tournament, players get
-- a finishing place and a prize, and the admin can set the payout percentages.
alter table cash_tables add column if not exists tournament_id text;
update cash_tables c set tournament_id = t.id
  from tournaments t
  where t.table_id = c.id and c.tournament_id is null;
create index if not exists cash_tables_tournament_idx on cash_tables (tournament_id);

alter table tournament_entries add column if not exists finish_place int;
alter table tournament_entries add column if not exists prize numeric(14, 2) not null default 0;
alter table tournament_entries add column if not exists busted_at timestamptz;

-- empty = automatic payouts by number of players; otherwise the admin's own percentages
alter table tournaments add column if not exists payouts_json text not null default '[]';
