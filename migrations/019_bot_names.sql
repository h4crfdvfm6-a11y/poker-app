-- Bots get real-sounding names (their name sets their personality, see
-- src/lib/poker/bots.ts). Rename the bots already sitting as "AI 3" etc.;
-- no two bots at one table share a name.
with names(i, name) as (values
  (0, 'Gary H.'),
  (1, 'Priya S.'),
  (2, 'Tom W.'),
  (3, 'Marco R.'),
  (4, 'Jade K.'),
  (5, 'Liam O.'),
  (6, 'Brian F.'),
  (7, 'Susan P.'),
  (8, 'Keith D.'),
  (9, 'Dave C.'),
  (10, 'Tina M.'),
  (11, 'Steve B.'),
  (12, 'Ricky V.'),
  (13, 'Kayla J.'),
  (14, 'Danny Z.'),
  (15, 'Harold G.'),
  (16, 'Walter N.'),
  (17, 'Margaret L.'),
  (18, 'Jamal A.'),
  (19, 'Nina T.'),
  (20, 'Owen E.'),
  (21, 'Kevin L.'),
  (22, 'Chloe B.'),
  (23, 'Barry S.'),
  (24, 'Victor M.'),
  (25, 'Elena R.'),
  (26, 'Charles W.'),
  (27, 'Emma T.'),
  (28, 'Paul K.'),
  (29, 'Sophie D.'),
  (30, 'Mike P.'),
  (31, 'Aisha N.'),
  (32, 'Lee C.'),
  (33, 'Rachel F.'),
  (34, 'John S.'),
  (35, 'Hannah W.'),
  (36, 'Alex V.'),
  (37, 'Sam R.'),
  (38, 'Nadia K.')
),
seated as (
  select s.table_id, s.seat_no, s.member_id,
         (row_number() over (partition by s.table_id order by s.seat_no)
          + abs(hashtext(s.table_id)::bigint)) % 39 as i
  from table_seats s
  where s.is_bot and s.member_id is not null and s.display_name like 'AI %'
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
