-- Player logins: one account (username + password) per person. In stage 2 one
-- account can be a member of several clubs (one members row per club).
create table if not exists accounts (
  id text primary key,
  username text not null,
  username_key text not null unique,
  password_hash text not null,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

alter table members add column if not exists account_id text references accounts(id);

create unique index if not exists members_account_club_idx
  on members(account_id, club_id) where account_id is not null;
