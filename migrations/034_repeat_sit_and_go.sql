-- Repeating Sit & Go: starts by itself when full, then an identical new one opens
-- for the next players. Real players only (tournaments never get test bots).
alter table tournaments add column if not exists repeats boolean not null default false;
