-- Club home page: the notice the club's owner/managers write for their players.
alter table clubs add column if not exists notice text not null default '';
