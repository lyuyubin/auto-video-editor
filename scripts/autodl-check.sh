#!/usr/bin/env bash
set -euo pipefail

echo "===== ports ====="
netstat -lntp 2>/dev/null | grep -E ':6006|:7860|:7862' || true

echo "===== site health ====="
curl -s http://127.0.0.1:6006/api/health || true
echo

echo "===== indextts status ====="
curl -s http://127.0.0.1:6006/api/indextts/status || true
echo

echo "===== audio recognition status ====="
curl -s http://127.0.0.1:6006/api/alignment/status || true
echo
