#!/usr/bin/env bash
# Builds a combined test coverage + pass/fail report from the JSON files
# produced by vitest (unit + integration `json` reporters, and the v8
# `json-summary` coverage reporter) and posts it to Telegram.
#
# Expected env vars:
#   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID  - Telegram destination (required)
#   TELEGRAM_MESSAGE_THREAD_ID            - forum topic/thread id (optional)
#   UNIT_STATUS, INTEGRATION_STATUS       - job result strings, e.g. "success"/"failure"/"skipped"
#   GITHUB_REPOSITORY, GITHUB_REF_NAME, GITHUB_ACTOR, GITHUB_RUN_ID, GITHUB_SERVER_URL
#
# Optional path overrides:
#   UNIT_RESULTS_FILE (default: test-results/unit-results.json)
#   INTEGRATION_RESULTS_FILE (default: test-results/integration-results.json)
#   COVERAGE_SUMMARY_FILE (default: coverage/coverage-summary.json)
set -euo pipefail

UNIT_RESULTS_FILE="${UNIT_RESULTS_FILE:-test-results/unit-results.json}"
INTEGRATION_RESULTS_FILE="${INTEGRATION_RESULTS_FILE:-test-results/integration-results.json}"
COVERAGE_SUMMARY_FILE="${COVERAGE_SUMMARY_FILE:-coverage/coverage-summary.json}"

: "${TELEGRAM_BOT_TOKEN:?TELEGRAM_BOT_TOKEN is required}"
: "${TELEGRAM_CHAT_ID:?TELEGRAM_CHAT_ID is required}"

# Renders "<passed>/<total> passed (<failed> failed)" from a vitest json
# reporter file, or "N/A" if the file is missing/unreadable (e.g. the job
# was skipped or crashed before writing results).
summarize_tests() {
  local file="$1"
  if [ ! -f "$file" ]; then
    echo "N/A"
    return
  fi
  jq -r '
    "\(.numPassedTests // 0)/\(.numTotalTests // 0) passed" +
    (if (.numFailedTests // 0) > 0 then " (\(.numFailedTests) failed)" else "" end) +
    (if (.numPendingTests // 0) > 0 then ", \(.numPendingTests) skipped" else "" end)
  ' "$file"
}

status_emoji() {
  case "$1" in
    success) echo "✅" ;;
    failure) echo "❌" ;;
    skipped) echo "⏭️" ;;
    cancelled) echo "🚫" ;;
    *) echo "❔" ;;
  esac
}

UNIT_SUMMARY="$(summarize_tests "$UNIT_RESULTS_FILE")"
INTEGRATION_SUMMARY="$(summarize_tests "$INTEGRATION_RESULTS_FILE")"

if [ -f "$COVERAGE_SUMMARY_FILE" ]; then
  COVERAGE_LINE="$(jq -r '
    .total |
    "Lines: \(.lines.pct)% | Statements: \(.statements.pct)% | Functions: \(.functions.pct)% | Branches: \(.branches.pct)%"
  ' "$COVERAGE_SUMMARY_FILE")"
else
  COVERAGE_LINE="N/A"
fi

UNIT_STATUS="${UNIT_STATUS:-unknown}"
INTEGRATION_STATUS="${INTEGRATION_STATUS:-unknown}"
UNIT_EMOJI="$(status_emoji "$UNIT_STATUS")"
INTEGRATION_EMOJI="$(status_emoji "$INTEGRATION_STATUS")"

if [ "$UNIT_STATUS" = "success" ] && [ "$INTEGRATION_STATUS" = "success" ]; then
  OVERALL_EMOJI="✅"
  OVERALL_TEXT="All Tests Passed"
else
  OVERALL_EMOJI="❌"
  OVERALL_TEXT="Test Run Failed"
fi

RUN_URL="${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}"

TEXT=$'\n'"${OVERALL_EMOJI} <b>${OVERALL_TEXT}</b>"$'\n\n'"Repository: ${GITHUB_REPOSITORY:-}"$'\n'"Branch: ${GITHUB_REF_NAME:-}"$'\n'"Triggered by: ${GITHUB_ACTOR:-}"$'\n\n'"${UNIT_EMOJI} <b>Unit Tests</b>: ${UNIT_SUMMARY}"$'\n'"${INTEGRATION_EMOJI} <b>Integration Tests</b>: ${INTEGRATION_SUMMARY}"$'\n\n'"📊 <b>Coverage</b>"$'\n'"${COVERAGE_LINE}"$'\n\n'"🔗 ${RUN_URL}"

curl -s -X POST \
  "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
  -d chat_id="${TELEGRAM_CHAT_ID}" \
  ${TELEGRAM_MESSAGE_THREAD_ID:+-d message_thread_id="$TELEGRAM_MESSAGE_THREAD_ID"} \
  -d parse_mode=HTML \
  --data-urlencode text="${TEXT}"
