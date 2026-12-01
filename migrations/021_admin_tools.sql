-- Admin emergency tools: a log of everything the admin does, and pausing tournaments.
create table if not exists admin_audit (
  id text primary key,
  action text not null,
  detail text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_created on admin_audit (created_at desc);
alter table tournaments add column if not exists paused_at timestamptz;
