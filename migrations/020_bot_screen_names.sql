-- The owner's 100 bot screen names (src/lib/poker/bots.ts). Rename every bot
-- seated now so no name is used twice anywhere in the club.
with names as (
  select (ord - 1)::int as i, name
  from unnest(array['flufbun', 'gazza_81', 'M3gaFizz', 'hadItPre', 'pinguish', 'RustyPedal', 'oiMacca', 'justPeelIt', 'lola_73', 'SoggyWaffle', 'R1otPanda', 'noodleKev', 'oneMoreOrbit', 'mazza02', 'SidewaysAl', 'bloopish', 'T1nyTusk', 'cassOnTilt', 'betUfold', 'beanzOnMic', 'Kiko_013', 'mardyOtter', 'whosNige', 'F0ggySpecs', 'ellzxo', 'badClutch', 'itslivv', 'TurnipTed', 'brbToast', 'd4zzer', 'PocketLint9', 'niko_404', 'FeralPeach', 'whoRaised', 'millsyyy', 'VexOnVespa', 'dudu_sp', 'SnapNap', 'ollieAFK', 'B4dSignals', 'luckyLeftSox', 'sammyj83', 'GravyBoat7', 'nahJustCall', 'pixelmidge', 'J4yRides', 'toffeetess', 'SeatSixSi', 'RoloAfter8', 'emi_gg', 'N1troMoth', 'teaGoneCold', 'joaovz7', 'MissMiso', 'riverPls', 'lennygg', 'DodgyWiper', 'K8ieBee', 'spudmode', 'FlatTyreKev', 'samir_q', 'BunnyOnTilt', 'm0ssy', 'AuntyJam', 'foldedAgain', 'finzinho', 'W0nkyWheel', 'boxroomdj', 'ShiftyGoose', 'zozo_92', 'pinkiePrawn', 'onlyOneOut', 'D1skoDuck', 'fredsShed', 'luuzito', 'mickOnMute', 'BiscuitKev', 'foldedJacks', 'lilRuckus', 'tashh_x', 'MoodyCrumpet', 'xRiffRaffx', 'gimmeAclub', 'rafita_10', 'B3taToast', 'nearlynate', 'WetOwl', 'miloAfter9', 'clickyThumb', 'onlyaPair', 'LUFC_maz', 'sushibaps', 'C4ctusKid', 'teo_011', 'wasSuited', 'TinyDetour', 'deezz_8', 'RogueRadish', 'halfAsleep7', 'lastBusLiam']) with ordinality as n(name, ord)
),
seated as (
  select s.table_id, s.seat_no, s.member_id,
         ((row_number() over (order by s.table_id, s.seat_no) - 1) % 100)::int as i
  from table_seats s
  where s.is_bot and s.member_id is not null
),
named as (
  select seated.*, names.name from seated join names using (i)
),
upd_seats as (
  update table_seats t set display_name = named.name
  from named
  where t.table_id = named.table_id and t.seat_no = named.seat_no and t.member_id = named.member_id
  returning t.member_id, named.name
)
update members m set display_name = upd_seats.name
from upd_seats
where m.id = upd_seats.member_id;
