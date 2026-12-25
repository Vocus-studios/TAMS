-- Phase 4: who came, and telling people about it.
CREATE TABLE attendance (
  event_id    uuid NOT NULL REFERENCES events(id) ON DELETE RESTRICT,
  player_id   uuid NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
  status      text NOT NULL CHECK (status IN ('present', 'late', 'excused', 'absent')),
  recorded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_id, player_id)
);
CREATE INDEX attendance_player ON attendance (player_id);

-- Once locked, the list is final. Only an administrator opens it again.
ALTER TABLE events ADD COLUMN attendance_locked_at timestamptz, ADD COLUMN attendance_locked_by uuid REFERENCES users(id) ON DELETE SET NULL;

-- The language of the last device this person used. Empty means unknown, and then they get both.
ALTER TABLE users ADD COLUMN language text CHECK (language IN ('en', 'ar'));

-- One row for the whole academy.
CREATE TABLE settings (
  only_one    boolean PRIMARY KEY DEFAULT true CHECK (only_one),
  remind_day  boolean NOT NULL DEFAULT true,
  remind_hour boolean NOT NULL DEFAULT true
);
INSERT INTO settings DEFAULT VALUES;

-- Everything the academy ever told people. The facts are kept as they were then; the words are made in each reader's language.
CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       text NOT NULL CHECK (kind IN ('reminder', 'changed', 'cancelled', 'message')),
  event_id   uuid REFERENCES events(id) ON DELETE SET NULL,
  data       jsonb NOT NULL,
  sent_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  -- After this moment it is no longer worth sending. For a reminder, when the session starts.
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX notifications_newest ON notifications (created_at DESC, id DESC);

CREATE TABLE notification_teams (
  notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  team_id         uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  PRIMARY KEY (notification_id, team_id)
);
CREATE INDEX notification_teams_team ON notification_teams (team_id);

CREATE TABLE notification_people (
  notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at         timestamptz,
  PRIMARY KEY (notification_id, user_id)
);
CREATE INDEX notification_people_user ON notification_people (user_id);

-- A phone that may be woken up. It goes with its sign-in, so signing out silences it.
CREATE TABLE push_devices (
  token      text PRIMARY KEY,
  session_id uuid NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE
);

-- One attempt to reach one person in one way. Written together with the change it is about, then sent by the courier.
CREATE TABLE deliveries (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  notification_id uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel         text NOT NULL CHECK (channel IN ('push', 'email')),
  push_token      text,
  status          text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'sent', 'delivered', 'failed', 'skipped')),
  attempts        integer NOT NULL DEFAULT 0,
  -- When to look at it next. Empty when there is nothing left to do.
  due_at          timestamptz DEFAULT now(),
  ticket          text,
  error           text,
  settled_at      timestamptz,
  CHECK ((channel = 'push') = (push_token IS NOT NULL))
);
CREATE INDEX deliveries_due ON deliveries (due_at) WHERE due_at IS NOT NULL;
CREATE INDEX deliveries_notification ON deliveries (notification_id, user_id);
CREATE UNIQUE INDEX deliveries_one_email ON deliveries (notification_id, user_id) WHERE channel = 'email';

-- Which reminders are done. The start is part of the key, so a moved session is reminded of again.
CREATE TABLE event_reminders (
  event_id  uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  starts_at timestamptz NOT NULL,
  hours     integer NOT NULL,
  PRIMARY KEY (event_id, starts_at, hours)
);
