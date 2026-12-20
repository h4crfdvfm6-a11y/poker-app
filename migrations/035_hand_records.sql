-- Hand history (ClubGG style): the cards, board and actions of each finished cash hand.
-- players_json: [{seat, memberId, name, cards: ["Ah","Kd"], folded, net, hand, shown}]
create table if not exists hand_records (
  hand_fee_id bigint primary key references hand_fees(id) on delete cascade,
  board text not null default '',
  button int not null default 0,
  players_json text not null default '[]',
  log_json text not null default '[]'
);
