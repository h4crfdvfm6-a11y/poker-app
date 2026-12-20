-- ClubGG-style Counter: the club's own chip balance (fees come in, owners top up),
-- and a record of every chip move between the club and its members.
alter table clubs add column if not exists counter_balance numeric(14, 2) not null default 0;

create table if not exists counter_trades (
  id bigserial primary key,
  club_id text not null,
  member_id text,
  kind text not null,
  amount numeric(14, 2) not null,
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists counter_trades_club_time_idx on counter_trades (club_id, created_at);
