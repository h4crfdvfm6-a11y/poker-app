-- ClubGG-style pop-up notice: shown once to each player when they open the club.
alter table clubs add column if not exists popup text not null default '';
alter table clubs add column if not exists popup_at timestamptz;
