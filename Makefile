.PHONY: install check build run db-up db-down

DB_URL ?= postgres://keyloop:keyloop-local-dev@127.0.0.1:55442/keyloop

install:
	npm ci

check:
	npm run lint
	npm run format:check
	npm run typecheck

build:
	npm run build

db-up:
	docker compose up -d db

# Data is preserved: this stops the container but never removes the volume.
db-down:
	docker compose stop db

run: install db-up build
	node scripts/smoke-t0.mjs --wait-db "$(DB_URL)"
	DATABASE_URL="$(DB_URL)" npm start
