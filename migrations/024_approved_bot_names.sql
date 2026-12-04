-- Bot names approved by the owner (2026-12-04): originals back, plus names with
-- numbers and symbols, fewer _ and years. Bots seated now take the new names.
with names as (
  select n, row_number() over () as i from unnest(array['justPeelIt','SteveM','T3rr4','M1ch3lle','M0ll1e','Fr4nk1e','luckyLuxy','IanW','ellzxo','P4ul!e','whoRaised','$amB','K@t3','K8ieBee','teaGoneCold','B4dSignals','J4zzy','Diego91','DodgyWiper','Dean84','Laura.K','@ce.Hi','SarahK','Ow3nz','InesP','MarcoV','B3cks','steadyEddie','V1ck1','ZoeB','quietQuads','J3ss!ca','Claire.B','J0nnyB','spudmode','allinAndy','nahJustCall','KwameA','DaveH82','MattH','Sh4r0n','C@rly','F0ggySpecs','ShuffleBex','Zo3y','H@nn4h','St3v0','ShiftyGoose','Piotr83','VexOnVespa','Kr1sty','R1otPanda','millsyyy','JoshM','MoodyCrumpet','Tomasz','Bev_62','HollyJ','T0mmo','PriyaS','pushyPaz','AmirS','D4n1ela','waitForKings','Ana90','@mberRose','J4yRides','G3mz','MikeD','luckyLeftSox','xRiffRaffx','Gr@ceful','whosNige','oiMacca','B3nnyBoi','JamesF','Sk1pp3r','Raj86','PocketLint9','hadItPre','toffeetess','FemiO','SofiaM','Tash_L','Neil.R','KellyR','F1onaG','cassOnTilt','AuntyJam','K3lly.B','Br0dy','NadiaK','Ch@z','OllieT','WetOwl','LucaR','JennyW','L1sa.M','itslivv','GoldTapsGav','Natalie.C','RobS','Ry4nO','bloopish','$harky.D','SnapNap','Hayley91','AishaK','D3bz','pinkiePrawn','MeiL','MissMiso','RoloAfter8','SidewaysAl','riverPls','GravyBoat7','N1ckyP','$ophie.k','d4zzer','Pam_H','R4gingRhino','Barry58','Tr4cyB','GeorgieB','Tr1c1a','Gary64','crispyDave','T1nyTusk','D1skoDuck','BiscuitKev','flufbun','RustyPedal','LisaJ','R1ckyT','deepPockets','MoKhan','M@xx','FeralPeach','mardyOtter','Dimitri','ZestyLime7','ElenaM','C4ctusKid','M@rkyM','chaosCarrot','Paige95','NickyB','El!e','NanaWaits','K!m.T','badClutch','M3gaFizz','J@ke.R','seeTheRiver','RogueRadish','MarkB','W0nkyWheel','Lauren88','N@tz','R0bbo','L0uLou','SoggyWaffle','ChrisP','onlyAces','Molly.T','noodleKev','betUfold','beanzOnMic','KateM','pinguish','MeganR','N1troMoth','Carl76','NunoS','Ray63','Jade_W','Le3sa','DannyBoy','oneMoreOrbit','SimonP','Tunde','Emma85','TurnipTed','pixelmidge','@lanT','@shleyB','brbToast','Rosie.K','BeckyLou','TonyG','Gaz.T','Jordan1974','BunnyOnTilt','m0ssy','AmyLou','PaulT37','Gill_R','R3b3l.R','RichC','Dazz4']::text[]) as n
),
bots as (
  select table_id, seat_no, member_id, row_number() over (order by table_id, seat_no) as i
  from table_seats where is_bot and member_id is not null
)
update table_seats s set display_name = names.n
from bots join names on names.i = bots.i
where s.table_id = bots.table_id and s.seat_no = bots.seat_no;

update members m set display_name = s.display_name
from table_seats s
where s.member_id = m.id and s.is_bot and m.role = 'bot';
