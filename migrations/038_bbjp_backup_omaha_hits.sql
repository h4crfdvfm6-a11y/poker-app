-- Bad Beat Jackpot like the big rooms:
--  * a backup pot: part of every jackpot fee is kept back, and after a win the
--    jackpot restarts from it instead of from zero;
--  * a separate Omaha jackpot (loses with Four of a Kind or better), its own backup;
--  * a record of every win (winners list + "jackpot hit" announcements).
alter table bbjp_settings add column if not exists backup numeric(14, 2) not null default 0;
alter table bbjp_settings add column if not exists backup_pct numeric(5, 2) not null default 20;
alter table bbjp_settings add column if not exists omaha_balance numeric(14, 2) not null default 0;
alter table bbjp_settings add column if not exists omaha_backup numeric(14, 2) not null default 0;

create table if not exists bbjp_hits (
  id bigserial primary key,
  club_id text not null,
  table_id text not null,
  table_title text not null default '',
  game_type text not null default 'NLH',
  hand_no int not null,
  pot_kind text not null default 'holdem',
  pool numeric(14, 2) not null,
  loser_name text not null,
  loser_hand text not null default '',
  loser_pay numeric(14, 2) not null,
  winner_name text not null,
  winner_hand text not null default '',
  winner_pay numeric(14, 2) not null,
  others_pay numeric(14, 2) not null default 0,
  others_count int not null default 0,
  next_start numeric(14, 2) not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists bbjp_hits_club_time_idx on bbjp_hits (club_id, created_at);
