#!/bin/sh
# First boot only: the API gets its own role that owns one database and nothing else.
set -eu
psql -v ON_ERROR_STOP=1 -v pw="$APP_DB_PASSWORD" --username postgres <<'SQL'
CREATE ROLE tams LOGIN PASSWORD :'pw' NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE DATABASE tams OWNER tams;
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
SQL
