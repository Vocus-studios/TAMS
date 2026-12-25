CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE user_role AS ENUM ('admin', 'coach', 'parent', 'player');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext NOT NULL UNIQUE,
  username      citext UNIQUE CHECK (username !~ '@'),
  full_name     text NOT NULL,
  role          user_role NOT NULL,
  password_hash text,                       -- null until the invited person sets one
  archived_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL,
  remember     boolean NOT NULL,
  device       text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Keyed by a hash of what was typed, whether or not it matches an account, so a
-- lockout reveals neither that an account exists nor which username belongs to an email.
CREATE TABLE login_attempts (
  key          text PRIMARY KEY,
  failures     integer NOT NULL,
  last_attempt timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE password_tokens (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE audit_log (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at       timestamptz NOT NULL DEFAULT now(),
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action   text NOT NULL,
  subject  text
);
