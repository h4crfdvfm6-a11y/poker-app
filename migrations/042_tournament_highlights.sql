-- One private summary per entry. Never copy a deck, board or opponent cards.
create table if not exists tournament_highlights (
  tournament_id text not null,
  member_id text not null,
  last_at bigint not null,
  last_cards text not null,
  best_score int not null,
  best_cards text,
  loss_score int not null,
  loss_cards text,
  primary key (tournament_id, member_id),
  foreign key (tournament_id, member_id)
    references tournament_entries(tournament_id, member_id) on delete cascade
);
