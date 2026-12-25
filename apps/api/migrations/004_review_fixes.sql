-- Saving from a form that is out of date is refused, so nobody's change is erased unseen.
ALTER TABLE users      ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE sports     ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE teams      ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE players    ADD COLUMN version integer NOT NULL DEFAULT 1;
ALTER TABLE enrolments ADD COLUMN version integer NOT NULL DEFAULT 1;

-- fold() now also reads Arabic digits as Western ones and ignores invisible characters.
DROP INDEX sports_name;
DROP INDEX teams_name;
CREATE OR REPLACE FUNCTION fold(value text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT translate(lower(btrim(value)), 'أإآٱىةؤئ' || '٠١٢٣٤٥٦٧٨٩' || '۰۱۲۳۴۵۶۷۸۹'
    || U&'\0640\064B\064C\064D\064E\064F\0650\0651\0652\0670\200B\200C\200D\200E\200F\2066\2067\2068\2069\FEFF',
    'اااايهوي' || '0123456789' || '0123456789')
$$;
CREATE UNIQUE INDEX sports_name ON sports (fold(name));
CREATE UNIQUE INDEX teams_name ON teams (sport_id, fold(name));

-- Not unique: two real people can share a name and a birthday. The API asks before adding a second one.
CREATE INDEX players_same_person ON players (date_of_birth, fold(full_name));
