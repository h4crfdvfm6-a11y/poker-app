-- Players ask the club for chips; the owners are told on their phones.
create table if not exists chip_requests (
  id text primary key,
  member_id text not null references members(id),
  amount numeric(14, 2) not null,
  status text not null default 'pending', -- pending | sent | declined | cancelled
  sent_amount numeric(14, 2),
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index if not exists chip_requests_status_idx on chip_requests (status, created_at);
-- one waiting request per player
create unique index if not exists chip_requests_one_pending on chip_requests (member_id) where status = 'pending';

-- Phones of the owners that get a notification for each request (switch on/off per phone).
create table if not exists push_devices (
  endpoint text primary key,
  keys_json text not null default '{}',
  label text not null default '',
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Small app settings (the app's own notification signing key lives here).
create table if not exists app_settings (
  key text primary key,
  value text not null
);
