-- Admin chooses, per cash table and per tournament, whether bots may sit.
-- Existing cash tables keep the bots they already use. Tournaments stay players-only unless chosen.
alter table cash_tables add column if not exists bots_enabled boolean not null default true;
alter table tournaments add column if not exists bots_enabled boolean not null default false;
