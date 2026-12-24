# TECHVERSE developer tasks. Go runs with the local toolchain only.
export GOTOOLCHAIN := local
GO := go

.PHONY: dev db-up db-down migrate api test test-integration lint typecheck build check

dev: ## run the web app
	pnpm dev

db-up: ## start Postgres and wait until it is healthy
	docker compose up -d --wait postgres

db-down: ## stop the local stack (data volume kept)
	docker compose down

migrate: ## apply pending database migrations
	$(GO) run ./apps/api/cmd/api migrate up

api: ## run the API locally (applies migrations first)
	$(GO) run ./apps/api/cmd/api serve -migrate

test: ## unit tests: web + Go
	pnpm test
	$(GO) test -race ./...

test-integration: ## Go tests including those that need Postgres (make db-up first)
	$(GO) test -race -tags integration ./...

lint:
	pnpm lint
	$(GO) vet ./...

typecheck:
	pnpm typecheck

build:
	pnpm build
	$(GO) build ./...

check: lint typecheck test build
