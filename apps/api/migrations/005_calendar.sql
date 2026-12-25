-- Phase 3: venues and the calendar. Matches (phase 7) will be events too, so one rule keeps everything from overlapping.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE venues (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  address     text,
  archived_at timestamptz,
  version     integer NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX venues_name ON venues (fold(name));

-- "sessions" already means who is signed in, so what the academy calls a session is an event here.
CREATE TABLE events (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type         text NOT NULL CHECK (type IN ('training', 'fitness', 'tactics', 'trial')),
  team_id      uuid NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
  -- Empty after its coach left the team or was archived: somebody has to choose another one.
  coach_id     uuid REFERENCES users(id) ON DELETE RESTRICT,
  venue_id     uuid NOT NULL REFERENCES venues(id) ON DELETE RESTRICT,
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL,
  -- Shared by the events of one weekly repeat.
  series_id    uuid,
  cancelled_at timestamptz,
  version      integer NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '12 hours'),
  -- One may start the moment another ends. Checked after each statement, so a whole series can move by a week at once.
  CONSTRAINT events_team_free  EXCLUDE USING gist (team_id  WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (cancelled_at IS NULL) DEFERRABLE INITIALLY IMMEDIATE,
  CONSTRAINT events_coach_free EXCLUDE USING gist (coach_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (cancelled_at IS NULL) DEFERRABLE INITIALLY IMMEDIATE,
  CONSTRAINT events_venue_free EXCLUDE USING gist (venue_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (cancelled_at IS NULL) DEFERRABLE INITIALLY IMMEDIATE
);
CREATE INDEX events_starts ON events (starts_at);
CREATE INDEX events_series ON events (series_id) WHERE series_id IS NOT NULL;
