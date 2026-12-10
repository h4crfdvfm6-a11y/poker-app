-- Clubs stage 2b: each club runs its own admin. The admin log and the owners'
-- notification phones belong to a club (old rows = Shark Club).
alter table admin_audit add column if not exists club_id text;
alter table push_devices add column if not exists club_id text not null default 'club_fa_poker';
create index if not exists admin_audit_club_idx on admin_audit (club_id, created_at);
