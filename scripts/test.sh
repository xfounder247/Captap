#!/usr/bin/env bash
# Runs all tests on a throwaway PostgreSQL 16 + Node 22 setup. Run as a non-root user.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=${PGBIN:-/usr/lib/postgresql/16/bin}
DIR=$(mktemp -d)
"$BIN/initdb" -D "$DIR/data" -U postgres -A trust >/dev/null
"$BIN/pg_ctl" -D "$DIR/data" -o "-k $DIR -c listen_addresses=''" -l "$DIR/log" -w start >/dev/null
trap '"$BIN/pg_ctl" -D "$DIR/data" -w stop >/dev/null; rm -rf "$DIR"' EXIT
P=(psql -h "$DIR" -U postgres -d postgres -v ON_ERROR_STOP=1 -q -t -A)
"${P[@]}" -f database/migrations/001_init.sql
"${P[@]}" -f database/tests/isolation.sql
node --experimental-strip-types --test backend/src/loyalty/engine.test.ts
# API tests on a clean database, signing in to PostgreSQL with a password (SCRAM)
"${P[@]}" -c "ALTER ROLE postgres PASSWORD 'test-pw'" -c "CREATE DATABASE api"
sed -i.bak '1i host all all 127.0.0.1/32 scram-sha-256' "$DIR/data/pg_hba.conf"
"$BIN/pg_ctl" -D "$DIR/data" -o "-k $DIR -c listen_addresses=127.0.0.1 -p 54329" -l "$DIR/log" -w restart >/dev/null
export DATABASE_URL="postgres://postgres:test-pw@127.0.0.1:54329/api"
for f in database/migrations/*.sql; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null; done
node --experimental-strip-types --test backend/src/app.test.ts
