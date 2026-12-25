-- A phone can lose the answer to a refresh. The previous token stays usable until its successor is first used.
ALTER TABLE sessions
  ADD COLUMN generation integer NOT NULL DEFAULT 1,
  ADD COLUMN previous_hash text;
