-- Clubs stage 4: players can block and report each other; the app owners can pause a club.
create table if not exists player_blocks (
  blocker_id text not null references members(id),
  blocked_id text not null references members(id),
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id)
);

create table if not exists player_reports (
  id text primary key,
  club_id text not null references clubs(id),
  reporter_id text not null references members(id),
  -- null = a report about the whole club (goes to the app owners only)
  reported_id text references members(id),
  table_id text,
  reason text not null,
  note text not null default '',
  status text not null default 'open',
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index if not exists player_reports_open on player_reports(club_id) where status = 'open';

alter table clubs add column if not exists suspended_at timestamptz;
