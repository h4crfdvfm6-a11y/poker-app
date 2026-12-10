-- Clubs stage 3: anyone with a login can ask to open a club (the app owners
-- approve it) and ask to join a club with its club ID (that club's owner accepts).
alter table clubs add column if not exists logo text;
alter table clubs add column if not exists status text not null default 'active';
alter table clubs add column if not exists owner_account_id text references accounts(id);

create table if not exists club_applications (
  id text primary key,
  account_id text not null references accounts(id),
  owner_name text not null,
  club_name text not null,
  logo text,
  note text not null default '',
  status text not null default 'pending',
  club_id text references clubs(id),
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create unique index if not exists club_applications_one_pending
  on club_applications(account_id) where status = 'pending';

create table if not exists club_join_requests (
  id text primary key,
  club_id text not null references clubs(id),
  account_id text not null references accounts(id),
  display_name text not null,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create unique index if not exists club_join_requests_one_pending
  on club_join_requests(club_id, account_id) where status = 'pending';
