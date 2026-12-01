-- BBJP ladder now moves one step every 50 qualifying hands (any blind level)
-- instead of every 50 chips collected. cycle_collections now counts hands.
-- Keep the jackpot on the step it has already reached (it only goes back to
-- Aces full of Kings when someone wins): step n → n * 50 + 1 hands.
update bbjp_settings
set cycle_collections = case
  when coalesce(cycle_collections, 0) <= 0 then 0
  else least(11, floor((cycle_collections - 1) / 50)) * 50 + 1
end;
