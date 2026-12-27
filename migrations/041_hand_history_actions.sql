-- Structured hand history: every blind, ante and betting action in order, with the
-- seat's stable player id, amounts and the pot after each one. Starting stacks are kept too.
-- Stored as JSON: {"v": 2, "startStacks": [...], "history": [...]}. Empty string = a hand
-- saved before this existed (only the text log in log_json is there).
alter table hand_records add column if not exists history_json text not null default '';
