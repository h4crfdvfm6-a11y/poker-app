-- ClubGG-style club data: every finished cash hand is kept with its rake (fee),
-- and each player's share of that fee and their win or loss in the hand.
create table if not exists hand_fees (
  id bigserial primary key,
  club_id text not null,
  table_id text not null,
  hand_no int not null,
  game_type text not null default 'NLH',
  title text not null default '',
  sb numeric(14, 2) not null default 0,
  bb numeric(14, 2) not null default 0,
  buyin numeric(14, 2) not null default 0,
  pot numeric(14, 2) not null default 0,
  rake numeric(14, 2) not null default 0,
  jackpot numeric(14, 2) not null default 0,
  created_at timestamptz not null default now(),
  unique (table_id, hand_no)
);
create index if not exists hand_fees_club_time_idx on hand_fees (club_id, created_at);

create table if not exists member_fees (
  hand_fee_id bigint not null references hand_fees(id) on delete cascade,
  club_id text not null,
  member_id text not null,
  fee numeric(14, 2) not null default 0,
  net numeric(14, 2) not null default 0,
  created_at timestamptz not null default now(),
  primary key (hand_fee_id, member_id)
);
create index if not exists member_fees_club_member_idx on member_fees (club_id, member_id);
