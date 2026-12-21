-- One settlement row per finished cash hand, so a retry cannot pay rake or a jackpot twice.
create table if not exists hand_economy (
  table_id text not null,
  hand_no int not null,
  primary key (table_id, hand_no)
);

create unique index if not exists bbjp_hits_table_hand_uidx on bbjp_hits (table_id, hand_no);
