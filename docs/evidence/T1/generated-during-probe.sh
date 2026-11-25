#!/usr/bin/env bash
# Scratch probe for ADR 0002: a GENERATED STORED tstzrange column under a GiST exclusion, and a direct write to it.
# Not the T2 schema. Synthetic data only. Host-only alternate image (the daemon cannot pull the official image).
set -u
IMG='pgvector/pgvector@sha256:7b822b0aac60967beb1ea5e576b8602c94c300a157d187f385ae3e0da199b90a'
NAME="keyloop-t1-probe-$$"
docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=probe "$IMG" >/dev/null || exit 3
trap 'docker stop "$NAME" >/dev/null 2>&1' EXIT
for _ in $(seq 1 30); do docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 3
docker exec -i "$NAME" psql -U postgres -v ON_ERROR_STOP=0 <<'SQL'
\set VERBOSITY verbose
select version();
create extension if not exists btree_gist;
create table t (id int, bay int, start_at timestamptz not null, end_at timestamptz not null,
  during tstzrange generated always as (tstzrange(start_at, end_at, '[)')) stored,
  constraint bay_no_overlap exclude using gist (bay with =, during with &&));
insert into t (id, bay, start_at, end_at) values (1, 1, '2026-12-01 09:00+00', '2026-12-01 10:00+00');
insert into t (id, bay, start_at, end_at) values (2, 1, '2026-12-01 09:30+00', '2026-12-01 10:30+00');
insert into t (id, bay, start_at, end_at) values (3, 1, '2026-12-01 10:00+00', '2026-12-01 11:00+00');
insert into t (id, bay, start_at, end_at, during) values (4, 2, '2026-12-01 09:00+00', '2026-12-01 10:00+00', '[2026-12-01 09:00+00,2026-12-01 09:05+00)');
select id, bay, during from t order by id;
SQL
