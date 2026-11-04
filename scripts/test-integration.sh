#!/usr/bin/env bash
# Runs the integration suite. Locally, brings up the throwaway
# Postgres/Redis containers if they aren't already running and tears down
# only what it started. In CI, Postgres/Redis are already provisioned via
# the GitHub Actions `services:` block, so container management is skipped
# entirely (also avoids a port clash with the already-bound 5433/6380).
set -euo pipefail

COMPOSE_FILE="docker/docker-compose.test.yaml"
STARTED_DB=0

if [ -z "${CI:-}" ]; then
  if [ -z "$(docker compose -f "$COMPOSE_FILE" ps --status running --quiet postgres-test)" ]; then
    echo "Starting integration test containers ($COMPOSE_FILE)..."
    docker compose -f "$COMPOSE_FILE" up -d
    STARTED_DB=1
  fi

  # Poll Docker's own healthcheck status rather than calling pg_isready
  # directly: on a fresh volume, Postgres reports ready once, then restarts
  # to apply init scripts (e.g. `CREATE EXTENSION postgis`), which closes
  # that first connection. The healthcheck only reports "healthy" once it
  # succeeds past that restart.
  echo "Waiting for Postgres to be ready..."
  cid="$(docker compose -f "$COMPOSE_FILE" ps -q postgres-test)"
  tries=0
  until [ "$(docker inspect -f '{{.State.Health.Status}}' "$cid" 2>/dev/null)" = "healthy" ]; do
    tries=$((tries + 1))
    if [ "$tries" -ge 60 ]; then
      echo "Postgres did not become healthy in time" >&2
      docker compose -f "$COMPOSE_FILE" logs postgres-test >&2
      exit 1
    fi
    sleep 1
  done

  cleanup() {
    if [ "$STARTED_DB" = "1" ]; then
      echo "Stopping integration test containers..."
      docker compose -f "$COMPOSE_FILE" down
    fi
  }
  trap cleanup EXIT
fi

npx vitest run --config vitest.integration.config.mts
