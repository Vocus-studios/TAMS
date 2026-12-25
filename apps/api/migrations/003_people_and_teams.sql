-- Phase 2: sports, teams, player profiles, families and enrolment.

-- One form for searching and for unique names: letter case, Arabic vowel marks and spelling variants do not matter.
CREATE FUNCTION fold(value text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT translate(lower(btrim(value)), 'أإآٱىةؤئ' || U&'\0640\064B\064C\064D\064E\064F\0650\0651\0652\0670', 'اااايهوي')
$$;

ALTER TABLE users ADD COLUMN phone text, ADD COLUMN qualifications text;

CREATE TABLE sports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  description text,
  min_age     smallint CHECK (min_age BETWEEN 1 AND 99),
  max_age     smallint CHECK (max_age BETWEEN 1 AND 99),
  archived_at timestamptz,
  CHECK (min_age <= max_age)
);
CREATE UNIQUE INDEX sports_name ON sports (fold(name));

CREATE TABLE teams (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sport_id    uuid NOT NULL REFERENCES sports(id) ON DELETE RESTRICT,
  name        text NOT NULL,
  min_age     smallint CHECK (min_age BETWEEN 1 AND 99),
  max_age     smallint CHECK (max_age BETWEEN 1 AND 99),
  archived_at timestamptz,
  CHECK (min_age <= max_age)
);
CREATE UNIQUE INDEX teams_name ON teams (sport_id, fold(name));

-- A profile, not an account: most young players never sign in.
CREATE TABLE players (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  full_name     text NOT NULL,
  date_of_birth date NOT NULL,
  phone         text,
  email         text,
  medical_notes text,
  archived_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE team_coaches (
  team_id  uuid NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
  coach_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  PRIMARY KEY (team_id, coach_id)
);
CREATE INDEX team_coaches_coach ON team_coaches (coach_id);

CREATE TYPE player_status AS ENUM ('active', 'injured');
CREATE TABLE team_players (
  team_id   uuid NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
  status    player_status NOT NULL DEFAULT 'active',
  PRIMARY KEY (team_id, player_id)
);
CREATE INDEX team_players_player ON team_players (player_id);

CREATE TABLE guardians (
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
  parent_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  PRIMARY KEY (player_id, parent_id)
);
CREATE INDEX guardians_parent ON guardians (parent_id);

CREATE TABLE enrolments (
  player_id       uuid NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
  sport_id        uuid NOT NULL REFERENCES sports(id) ON DELETE RESTRICT,
  experience      text NOT NULL CHECK (experience IN ('none', 'some', 'competitive')),
  emergency_name  text NOT NULL,
  emergency_phone text NOT NULL,
  notes           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, sport_id)
);
CREATE INDEX enrolments_sport ON enrolments (sport_id);
