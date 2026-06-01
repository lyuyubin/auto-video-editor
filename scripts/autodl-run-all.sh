#!/usr/bin/env bash
set -euo pipefail

APP_DIR="${APP_DIR:-/root/autodl-tmp/auto-video-editor-fixed-final}"

if ! command -v screen >/dev/null 2>&1; then
  echo "screen is not installed. Run the two start scripts in separate terminals."
  exit 1
fi

screen -dmS indextts bash "$APP_DIR/scripts/autodl-start-indextts.sh"
sleep 3
screen -dmS auto-video-site bash "$APP_DIR/scripts/autodl-start-site.sh"

echo "Started background sessions:"
screen -ls | grep -E 'indextts|auto-video-site' || true
echo
echo "Check status with:"
echo "bash $APP_DIR/scripts/autodl-check.sh"
echo
echo "View logs with:"
echo "screen -r indextts"
echo "screen -r auto-video-site"
