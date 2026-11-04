#!/usr/bin/env bash
# Parses a k6 --summary-export JSON report and posts a run summary to
# Telegram.
#
# Expected env vars:
#   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID  - Telegram destination (required)
#   TELEGRAM_MESSAGE_THREAD_ID            - forum topic/thread id (optional)
#   K6_STATUS                             - k6 step outcome, e.g. "success"/"failure"/"skipped"
#   PROFILE, TARGET                       - which profile/journey was run
#   GITHUB_REPOSITORY, GITHUB_REF_NAME, GITHUB_ACTOR, GITHUB_RUN_ID, GITHUB_SERVER_URL
#
# Optional path override:
#   SUMMARY_FILE (default: load-test-results/summary.json)
set -euo pipefail

SUMMARY_FILE="${SUMMARY_FILE:-load-test-results/summary.json}"

: "${TELEGRAM_BOT_TOKEN:?TELEGRAM_BOT_TOKEN is required}"
: "${TELEGRAM_CHAT_ID:?TELEGRAM_CHAT_ID is required}"

status_emoji() {
  case "$1" in
    success) echo "✅" ;;
    failure) echo "❌" ;;
    skipped) echo "⏭️" ;;
    cancelled) echo "🚫" ;;
    *) echo "❔" ;;
  esac
}

K6_STATUS="${K6_STATUS:-unknown}"
K6_EMOJI="$(status_emoji "$K6_STATUS")"
PROFILE="${PROFILE:-unknown}"
TARGET="${TARGET:-unknown}"

if [ -f "$SUMMARY_FILE" ]; then
  METRICS_LINE="$(jq -r '
    .metrics as $m |
    (($m.http_reqs.count // 0) | floor) as $reqs |
    ((($m.http_req_failed.rate // 0) * 10000 | round) / 100) as $failPct |
    ((($m.checks.rate // 0) * 10000 | round) / 100) as $checkPct |
    ((($m.http_req_duration.avg // 0) * 100 | round) / 100) as $avgMs |
    ((($m.http_req_duration["p(95)"] // 0) * 100 | round) / 100) as $p95Ms |
    "Requests: \($reqs)\nFailed: \($failPct)%\nChecks passed: \($checkPct)%\nAvg duration: \($avgMs)ms\np(95) duration: \($p95Ms)ms"
  ' "$SUMMARY_FILE" 2>/dev/null || echo "Could not parse summary file.")"
else
  METRICS_LINE="No summary file found (k6 may have crashed before writing results)."
fi

RUN_URL="${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}"

TEXT=$'\n'"${K6_EMOJI} <b>Load Test Report</b>"$'\n\n'"Repository: ${GITHUB_REPOSITORY:-}"$'\n'"Branch: ${GITHUB_REF_NAME:-}"$'\n'"Triggered by: ${GITHUB_ACTOR:-}"$'\n'"Profile: ${PROFILE}"$'\n'"Target: ${TARGET}"$'\n\n'"📊 <b>Metrics</b>"$'\n'"${METRICS_LINE}"$'\n\n'"🔗 ${RUN_URL}"

curl -s -X POST \
  "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage" \
  -d chat_id="${TELEGRAM_CHAT_ID}" \
  ${TELEGRAM_MESSAGE_THREAD_ID:+-d message_thread_id="$TELEGRAM_MESSAGE_THREAD_ID"} \
  -d parse_mode=HTML \
  --data-urlencode text="${TEXT}"
