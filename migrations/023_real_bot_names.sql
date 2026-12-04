-- Bot names: ordinary screen names (men and women) instead of the funny ones.
-- Bots sitting at tables right now take the new names; the next hand shows them.
with names as (
  select n, row_number() over () as i from unnest(array['Barry58','Gary_P','Joe_S','Olivia1996','Derek_S','Owen_H','KateM','Angela_P','Dean84','Tomasz_W','Jenny_W','Kenny_D','JohnnyR77','Carlos_M','Tunde_A','DaveH82','Josh1997','Dylan_P','Neil_R','Alison_W','Mike_T73','Gav1985','Kelly1987','Jordan1974','Wayne_S','Andre_L','Carl1976','Tom1990','Emma_L','Sue_B','Rob1982','Lynn_S','Tracy1972','Jackie1964','Molly_T','Karen_L','Pam_H','Tina1977','Hassan_K','Harry_W','Graham_H','Carol_D','PaulT37','Hannah1993','Sam1987','Nuno_S','Clive_W','Carly1988','Stevie88','PaulG','Claire_B','Ellie_P','Rhys_D','Freya1997','Danielle_S','Terry1965','Gill_R','Diego1991','Kieran_M','Kyle1996','Priya_S','Jon_E','Fatima1992','Pete1969','George1989','Aaron1994','Sharon_K','Andy1979','Callum_S','Pedro_A','Will_S','Jade_W','Zoe1989','Trevor_B','IanW','Becky_D','Reece_M','Nadia_K','Emma1985','Jamie1995','Raj1986','MarkB','Ewan_M','Charlie_R','Nicola_H','Helen1975','Holly_J','Laura_K','Colin_M','Chris1988','SarahK','Ella_C','Glen_R','Amir_S','Ana1990','Aisha_K','MikeD','Mo_Khan','Abbie_R','Amanda1980','Daisy1994','Adam_P','Shaun_T','Louise_G','Ben_A92','Gareth1978','Yasmin_A','Femi_O','Ali1988','Tyler_J','Laura1990','Roy1959','SteveM','Kim_B','Julie_R','Kev_O','Luke_M','Matty_K','Phil_G','Connor_B','Piotr1983','Michelle79','Rosie_K','Frank_G','Wendy1966','Paige1995','Sofia1991','Mick1970','Rachel_S','Jo_M','Danny1990','Marco1980','Rebecca_W','Luca_R','Ray1963','Nathan_C','Gary64','LisaJ82','Keith_P','Mark1976','Vicky1986','Gemma_T','Liam_D','Grace_M','Tasha_L','Craig_L','Sophie_W','Ines_P','Dan_W','Jack1993','Debbie1968','Leanne1984','Scott_D','OllieT','Megan_R','Bill_H','Jess_T','Darren1983','Lucy_A','Alan_F','Bev1962','Kwame1985','Martin_B','Amy1991','RobS','Sean_O','Mandy_R','SarahB84','Mia1998','Natalie_C','Ruth1970','Elena_M','Linda_F','Maria_G','Paddy1972','Jason_T','Katie_H','NickyB','Steph_C','Chloe_B','Tony_M66','Dimitri_K','Simon1971','Alex_T','Davey_B','RichC','Tom_W','Ross1984','Donna_P','JamesF','Kirsty_M','Ethan_B','Ryan_J','Sam_Jones','MattH','Lee_K91','Mei_L','Lewis1992','Stuart1981','Brian1967']::text[]) as n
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
