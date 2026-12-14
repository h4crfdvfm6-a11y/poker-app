-- Members page: a private note the club's owner/managers keep about a player
-- (their real name, say). Players never see it.
alter table members add column if not exists alias text not null default '';
