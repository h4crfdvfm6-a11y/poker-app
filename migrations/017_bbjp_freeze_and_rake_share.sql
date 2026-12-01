-- BBJP admin controls: freeze the ladder on a chosen hand, and the jackpot is
-- now paid from the rake (rake_share_pct % of it) instead of a fixed ½ big blind.
alter table bbjp_settings add column if not exists frozen boolean not null default false;
alter table bbjp_settings add column if not exists frozen_hand text;
alter table bbjp_settings add column if not exists rake_share_pct numeric(5, 2) not null default 25;
alter table bbjp_settings add column if not exists club_rake_percent numeric(5, 2);
alter table bbjp_settings add column if not exists club_rake_cap_bb numeric(6, 2);
