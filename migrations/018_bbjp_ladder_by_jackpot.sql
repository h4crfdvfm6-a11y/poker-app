-- Online BBJP ladder follows the jackpot itself: one level down for every
-- drop_every chips in the pot (admin setting, 50 like the live game).
-- ladder_base_* remember where the admin last set or unfroze the hand.
alter table bbjp_settings add column if not exists drop_every numeric(12, 2) not null default 50;
alter table bbjp_settings add column if not exists ladder_base_idx int not null default 0;
alter table bbjp_settings add column if not exists ladder_base_balance numeric(14, 2) not null default 0;
-- keep today's hand where it is: count from the jackpot as it is now
-- (-1 = the app fills in the current hand's position the first time it reads it)
update bbjp_settings set ladder_base_balance = balance, ladder_base_idx = -1;
