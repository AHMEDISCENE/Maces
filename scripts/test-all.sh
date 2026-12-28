#!/usr/bin/env bash
# The full test suite in four parts, two at a time, with a throwaway database. Prints the totals only.
# Run: bash scripts/test-all.sh 1 2     then     bash scripts/test-all.sh 3 4
# Needs Postgres 16 on this machine. Never point it at a real database: the tests empty what they use.
set -u
cd "$(dirname "$0")/.."
DIR=${MACES_PG_DIR:-/var/tmp/pgt}; BIN=${PG_BIN:-/usr/lib/postgresql/16/bin}; PORT=5499; P=postgres://postgres@localhost:$PORT
as() { if [ "$(id -u)" = 0 ]; then su postgres -c "$1"; else bash -c "$1"; fi; }
if ! pg_isready -q -h localhost -p $PORT; then
  if [ ! -s "$DIR/PG_VERSION" ]; then
    mkdir -p "$DIR"; if [ "$(id -u)" = 0 ]; then chown postgres "$DIR"; fi
    as "$BIN/initdb -D $DIR -U postgres -A trust" >/dev/null || exit 1
  fi
  as "$BIN/pg_ctl -D $DIR -o '-p $PORT -k /tmp' -l $DIR/log start -w" </dev/null >/dev/null || exit 1
fi
for d in t1 t2; do psql -qh localhost -p $PORT -U postgres -tc "select 1 from pg_database where datname='$d'" | grep -q 1 || createdb -h localhost -p $PORT -U postgres $d; done
LOGS=$(mktemp -d)
for i in "$@"; do (TEST_DATABASE_URL=$P/t$(( (i - 1) % 2 + 1 )) npx vitest run --shard=$i/4 >"$LOGS/$i.log" 2>&1) & done; wait
grep -hE "Tests |FAIL|Error:|skipped" "$LOGS"/*.log | sort -u | head -40; echo "Full output: $LOGS"
